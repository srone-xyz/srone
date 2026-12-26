// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {MerkleTree} from "@openzeppelin/contracts/utils/structs/MerkleTree.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {IPonsCurveFactory, IPonsInstantFactory, IPoolManager, PonsPools, PoolKey, SwapParams} from "./PonsPools.sol";

interface IHonkVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// @title SroneVault: one shared account that trades Pons tokens for holders of private notes.
/// @notice Experimental. Nobody outside has reviewed it. Money in it can be lost for good.
/// @dev A note is an amount of one asset that belongs to a key. The vault stores only its commitment. To spend a note its holder proves,
/// without saying which one, that the note is in the tree, that it is theirs, and that no money is created. Each proof names every
/// detail of its transaction, so whoever sends it can only send it or not.
///
/// Public: every deposit (wallet, size), every trade (token, amounts), every withdrawal (receiver, amount), and all times.
/// Not published: which deposit stands behind a trade or a withdrawal.
///
/// The owner can pause deposits and trades and open deposits to everybody once. The owner cannot move money, change a limit or
/// stop a withdrawal.
contract SroneVault is PonsPools, Ownable2Step, ReentrancyGuardTransient {
    using MerkleTree for MerkleTree.Bytes32PushTree;
    using SafeERC20 for IERC20;

    enum Action {
        Buy,
        Sell,
        Withdraw,
        Together
    }

    /// The part every proof has in common.
    /// @param root       Any root this vault ever had.
    /// @param nullifiers One per spent note; padding when a single note is spent.
    /// @param change     Note for what is left, or 0 when nothing is left and no note is wanted.
    /// @param inner      Unfinished note for what a swap returns. Ignored by withdrawals.
    struct Spend {
        bytes32 root;
        bytes32[2] nullifiers;
        bytes32 change;
        bytes32 inner;
        bytes proof;
    }

    /// A buy (`amount` is ETH, the fee is part of it) or a sell (`amount` is tokens, the fee comes out of the ETH received).
    struct Trade {
        address token;
        uint256 amount;
        uint256 minOut;
        uint256 fee;
        address feeTo;
        uint256 deadline;
    }

    struct Payment {
        address asset;
        uint256 amount;
        address to;
        uint256 fee;
        address feeTo;
        uint256 deadline;
    }

    /// What all entries of a shared exit have in common.
    struct Group {
        uint256 size;
        uint256 fee;
        address feeTo;
        uint256 deadline;
    }

    struct Exit {
        Spend spend;
        address to;
    }

    struct Bucket {
        uint128 room;
        uint64 at;
    }

    /// The asset number of ETH.
    address internal constant ETH = address(0);
    /// Order of the BN254 scalar field. The verifier counts modulo P, so the same value plus P would be a second name for one nullifier.
    uint256 internal constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint8 internal constant PAIR_TREE_DEPTH = 23;
    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    // Limits. All permanent: other limits need another vault.
    uint256 public constant SMALL = 0.005 ether;
    uint256 public constant MEDIUM = 0.02 ether;
    uint256 public constant LARGE = 0.05 ether;
    /// Deposits stop here. Trading profit may carry the ETH in the vault above it.
    uint256 public constant MAX_ETH = 5 ether;
    /// Smallest value of the hourly limits; above 4 ETH held they are a quarter of it.
    uint256 public constant HOURLY_ETH = 1 ether;
    uint256 public constant MAX_FEE = 0.001 ether;
    uint256 public constant MAX_PAIRS = 1 << PAIR_TREE_DEPTH;
    uint256 public constant MIN_TOGETHER = 3;
    uint256 public constant MAX_TOGETHER = 7;
    /// For a payment inside a group. Enough for a wallet, not enough to do harm.
    uint256 internal constant GROUP_PAYMENT_GAS = 50_000;

    IHonkVerifier public immutable verifier;

    MerkleTree.Bytes32PushTree private _tree;

    /// Pairs of notes added so far. Note `side` of pair n is leaf 2n + side.
    uint256 public pairCount;
    bytes32 public root;
    mapping(bytes32 root => bool) public isRoot;
    mapping(bytes32 nullifier => bool) public spent;
    /// What the vault owes in each asset: all unspent notes, and for ETH also `unclaimed`.
    mapping(address asset => uint256) public held;
    /// Group payments whose receiver refused the ETH. `claim` sends them again.
    mapping(address receiver => uint256) public unclaimed;

    Bucket private _exits;
    Bucket private _buys;

    bool public depositsPaused;
    bool public tradesPaused;
    /// False: only team wallets deposit. True for ever once set.
    bool public publicDeposits;
    mapping(address wallet => bool) public isTeam;

    /// Two new leaves of the tree. 0 is an empty place.
    event Notes(uint256 indexed pair, bytes32 left, bytes32 right);
    /// @param salt Lets the holder find the deposit again from the key alone.
    event Deposited(address indexed from, uint256 amount, bytes32 salt, bytes32 inner);
    event Bought(address indexed token, uint256 ethIn, uint256 received, uint256 fee, address feeTo, bytes32[2] nullifiers, bytes32 inner);
    event Sold(address indexed token, uint256 amount, uint256 ethCredited, uint256 fee, address feeTo, bytes32[2] nullifiers, bytes32 inner);
    /// @param amount Everything that left the notes, the fee included.
    event Withdrawn(address indexed asset, address indexed to, uint256 amount, uint256 fee, address feeTo, bytes32[2] nullifiers, bool together);
    event Skipped(uint256 entry);
    event Unclaimed(address indexed to, uint256 amount);
    event Claimed(address indexed to, uint256 amount);
    event DepositsPaused(bool paused);
    event TradesPaused(bool paused);
    event PublicDepositsOpened();

    error AlreadyOpen();
    error AlreadySpent(bytes32 nullifier);
    error BadAmount();
    error BadFee();
    error BadProof();
    error BadReceiver();
    error BadSize();
    error BuyLimit(uint256 room);
    error ExitLimit(uint256 room);
    error Expired();
    error NotAField();
    error NotOpenYet();
    error OnlyPoolManager();
    error PartlyFilled();
    error Paused();
    error PaymentFailed();
    error TokenShort();
    error TooFewLeft();
    error TooLittleReceived(uint256 received);
    error TreeFull();
    error UnknownRoot();
    error VaultFull();
    error WrongCount();

    constructor(
        IHonkVerifier verifier_,
        IPoolManager poolManager_,
        IPonsCurveFactory curveFactory_,
        IPonsInstantFactory instantFactory_,
        address owner_,
        address[] memory team
    ) PonsPools(poolManager_, curveFactory_, instantFactory_) Ownable(owner_) {
        verifier = verifier_;
        for (uint256 i; i < team.length; ++i) isTeam[team[i]] = true;
        root = _tree.setup(PAIR_TREE_DEPTH, _hash(0, 0), _hash);
        isRoot[root] = true;
        _exits = Bucket(uint128(HOURLY_ETH), uint64(block.timestamp));
        _buys = _exits;
    }

    /// Only the ETH of a sell comes in without a call.
    receive() external payable {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
    }

    // --------------------------------------------------------------------------------------------- money in

    /// @notice Turns one of the three fixed sizes into a note. No proof is needed: the amount is what was sent.
    /// @param inner Built from the depositor's key. A wrong value makes a note nobody can spend.
    function deposit(bytes32 inner, bytes32 salt) external payable nonReentrant {
        if (depositsPaused) revert Paused();
        if (!publicDeposits && !isTeam[msg.sender]) revert NotOpenYet();
        if (!_isSize(msg.value)) revert BadSize();
        if (held[ETH] + msg.value > MAX_ETH) revert VaultFull();
        held[ETH] += msg.value;
        _refund(_exits, msg.value);
        _push(_note(_field(inner), ETH, msg.value), 0);
        emit Deposited(msg.sender, msg.value, salt, inner);
    }

    // --------------------------------------------------------------------------------------------- trades

    /// @notice Buys `t.token` with `t.amount` ETH out of notes.
    /// @return received What the pool really paid, measured. The new note is worth exactly that.
    function buy(Spend calldata s, Trade calldata t) external nonReentrant returns (uint256 received) {
        if (tradesPaused) revert Paused();
        _checkFee(t.fee, t.feeTo);
        if (t.amount <= t.fee) revert BadAmount();
        PoolKey memory key = poolOf(t.token);
        uint256 before = IERC20(t.token).balanceOf(address(this));
        // A token that took money out of the vault: a newcomer would only pay the older holders.
        if (before < held[t.token]) revert TokenShort();
        _spend(s, ETH, t.amount, keccak256(abi.encode(block.chainid, address(this), Action.Buy, t)), t.deadline);

        uint256 room = _refill(_buys);
        if (t.amount > room) revert BuyLimit(room);
        _buys.room = uint128(room - t.amount);
        held[ETH] -= t.amount;

        _swap(key, true, t.amount - t.fee);
        received = IERC20(t.token).balanceOf(address(this)) - before;
        if (received < t.minOut || received == 0) revert TooLittleReceived(received);
        held[t.token] += received;
        _push(s.change, _note(s.inner, t.token, received));
        _pay(t.feeTo, t.fee);
        emit Bought(t.token, t.amount, received, t.fee, t.feeTo, s.nullifiers, s.inner);
    }

    /// @notice Sells `t.amount` of `t.token` out of notes. `t.minOut` is the least ETH credited to the new note, after the fee.
    /// @return credited Measured ETH less the fee.
    function sell(Spend calldata s, Trade calldata t) external nonReentrant returns (uint256 credited) {
        if (tradesPaused) revert Paused();
        _checkFee(t.fee, t.feeTo);
        if (t.amount == 0) revert BadAmount();
        PoolKey memory key = poolOf(t.token);
        _spend(s, t.token, t.amount, keccak256(abi.encode(block.chainid, address(this), Action.Sell, t)), t.deadline);
        held[t.token] -= t.amount;

        uint256 before = address(this).balance;
        _swap(key, false, t.amount);
        uint256 received = address(this).balance - before;
        if (received <= t.fee || received - t.fee < t.minOut) revert TooLittleReceived(received);
        credited = received - t.fee;
        held[ETH] += credited;
        _refund(_buys, credited);
        _push(s.change, _note(s.inner, ETH, credited));
        _pay(t.feeTo, t.fee);
        emit Sold(t.token, t.amount, credited, t.fee, t.feeTo, s.nullifiers, s.inner);
    }

    // --------------------------------------------------------------------------------------------- money out, never paused

    /// @notice Pays `p.amount` of `p.asset` (ETH is address 0) out of notes. Works without Pons, without a pool, without a relayer.
    /// @dev With `amount` equal to `fee` nothing is paid out: two notes become one. Tokens carry no fee, because a fee is always ETH.
    function withdraw(Spend calldata s, Payment calldata p) external nonReentrant {
        _checkFee(p.fee, p.feeTo);
        _checkReceiver(p.to);
        if (p.amount < p.fee || (p.asset != ETH && p.fee != 0) || (p.amount == 0 && s.change == 0)) revert BadAmount();
        _spend(s, p.asset, p.amount, keccak256(abi.encode(block.chainid, address(this), Action.Withdraw, p)), p.deadline);
        // Counted with the ETH from before this withdrawal.
        if (p.asset == ETH) _takeExit(p.amount, held[ETH]);
        held[p.asset] -= p.amount;
        if (s.change != 0) _push(s.change, 0);
        if (p.asset == ETH) {
            _pay(p.to, p.amount - p.fee);
            _pay(p.feeTo, p.fee);
        } else if (p.amount > 0) {
            IERC20(p.asset).safeTransfer(p.to, p.amount);
        }
        emit Withdrawn(p.asset, p.to, p.amount, p.fee, p.feeTo, s.nullifiers, false);
    }

    /// @notice Pays the same size to three or more receivers in one transaction.
    /// @dev Entries whose notes are already spent are left out, so somebody who left alone a moment earlier does not stop the others.
    /// A receiver that refuses the ETH does not stop them either; see `claim`. The entries can all come from one person: the vault
    /// counts withdrawals, not people.
    function exitTogether(Exit[] calldata exits, Group calldata g) external nonReentrant {
        uint256 n = exits.length;
        if (n < MIN_TOGETHER || n > MAX_TOGETHER) revert WrongCount();
        if (!_isSize(g.size)) revert BadSize();
        _checkFee(g.fee, g.feeTo);
        bytes32[] memory changes = new bytes32[](n + 1);
        bool[] memory valid = new bool[](n);
        uint256 count;
        uint256 changeCount;
        for (uint256 i; i < n; ++i) {
            if (!_checkEntry(exits[i], g)) {
                emit Skipped(i);
                continue;
            }
            if (exits[i].spend.change != 0) changes[changeCount++] = exits[i].spend.change;
            valid[i] = true;
            ++count;
        }
        if (count < MIN_TOGETHER) revert TooFewLeft();
        _takeExit(g.size * count, held[ETH]);
        held[ETH] -= g.size * count;
        for (uint256 i; i < changeCount; i += 2) _push(changes[i], changes[i + 1]);
        for (uint256 i; i < n; ++i) if (valid[i]) _payEntry(exits[i], g);
        _pay(g.feeTo, g.fee * count);
    }

    /// False when a note of this entry is already spent. Anything else that is wrong stops the whole transaction.
    function _checkEntry(Exit calldata e, Group calldata g) private returns (bool) {
        if (spent[e.spend.nullifiers[0]] || spent[e.spend.nullifiers[1]]) return false;
        _checkReceiver(e.to);
        _spend(e.spend, ETH, g.size, keccak256(abi.encode(block.chainid, address(this), Action.Together, e.to, g)), g.deadline);
        return true;
    }

    function _payEntry(Exit calldata e, Group calldata g) private {
        uint256 amount = g.size - g.fee;
        (bool ok,) = e.to.call{value: amount, gas: GROUP_PAYMENT_GAS}("");
        if (!ok) {
            unclaimed[e.to] += amount;
            held[ETH] += amount;
            emit Unclaimed(e.to, amount);
        }
        emit Withdrawn(ETH, e.to, g.size, g.fee, g.feeTo, e.spend.nullifiers, true);
    }

    /// @notice Sends a stored group payment to its receiver. Anybody may call it; the money goes nowhere else.
    function claim(address to) external nonReentrant {
        uint256 amount = unclaimed[to];
        if (amount == 0) revert BadAmount();
        unclaimed[to] = 0;
        held[ETH] -= amount;
        _pay(to, amount);
        emit Claimed(to, amount);
    }

    // --------------------------------------------------------------------------------------------- owner

    function pauseDeposits(bool paused) external onlyOwner {
        depositsPaused = paused;
        emit DepositsPaused(paused);
    }

    /// @notice Stops buys and sells for everybody. Withdrawals go on, tokens leave in kind.
    function pauseTrades(bool paused) external onlyOwner {
        tradesPaused = paused;
        emit TradesPaused(paused);
    }

    /// @notice Lets everybody deposit. Cannot be taken back, and there is no list of wallets after it.
    function openDeposits() external onlyOwner {
        if (publicDeposits) revert AlreadyOpen();
        publicDeposits = true;
        emit PublicDepositsOpened();
    }

    // --------------------------------------------------------------------------------------------- views

    /// @notice ETH that can be withdrawn right now, and ETH that can be spent on buys right now.
    function rooms() external view returns (uint256 exits, uint256 buys) {
        uint256 cap = _cap(held[ETH]);
        return (_room(_exits, cap), _room(_buys, cap));
    }

    // --------------------------------------------------------------------------------------------- pool

    /// @dev Exact input. Reverts unless the pool takes all of it. What came back is measured by the caller, not taken from here.
    function _swap(PoolKey memory key, bool isBuy, uint256 amountIn) private {
        poolManager.unlock(abi.encode(key, isBuy, amountIn));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        // The PoolManager calls back only the contract that unlocked it, and this contract does that only in `_swap`.
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        (PoolKey memory key, bool isBuy, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        int256 delta = poolManager.swap(
            key,
            SwapParams({zeroForOne: isBuy, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: isBuy ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1}),
            ""
        );
        int256 eth = delta >> 128;
        int256 tokens = int256(int128(delta));
        (int256 paid, int256 got) = isBuy ? (eth, tokens) : (tokens, eth);
        if (paid != -int256(amountIn)) revert PartlyFilled();
        if (got <= 0) revert TooLittleReceived(0);
        if (isBuy) {
            poolManager.settle{value: amountIn}();
        } else {
            poolManager.sync(key.currency1);
            IERC20(key.currency1).safeTransfer(address(poolManager), amountIn);
            poolManager.settle();
        }
        poolManager.take(isBuy ? key.currency1 : ETH, address(this), uint256(got));
        return "";
    }

    // --------------------------------------------------------------------------------------------- notes

    /// Marks the notes as spent and checks the proof. `details` is the hash of every parameter of the action.
    function _spend(Spend calldata s, address asset, uint256 amount, bytes32 details, uint256 deadline) private {
        if (block.timestamp > deadline) revert Expired();
        if (!isRoot[s.root]) revert UnknownRoot();
        if (amount > type(uint128).max) revert BadAmount();
        for (uint256 i; i < 2; ++i) {
            bytes32 n = _field(s.nullifiers[i]);
            if (spent[n]) revert AlreadySpent(n);
            spent[n] = true;
        }
        // Order of `main` in circuits/spend.
        bytes32[] memory inputs = new bytes32[](8);
        inputs[0] = s.root;
        inputs[1] = bytes32(uint256(uint160(asset)));
        inputs[2] = bytes32(amount);
        inputs[3] = bytes32(uint256(details) % P);
        inputs[4] = s.nullifiers[0];
        inputs[5] = s.nullifiers[1];
        inputs[6] = _field(s.change);
        inputs[7] = _field(s.inner);
        if (!verifier.verify(s.proof, inputs)) revert BadProof();
    }

    function _note(bytes32 inner, address asset, uint256 amount) private pure returns (bytes32) {
        if (amount > type(uint128).max) revert BadAmount();
        return bytes32(PoseidonT4.hash([uint256(inner), uint256(uint160(asset)), amount]));
    }

    function _push(bytes32 left, bytes32 right) private {
        if (pairCount == MAX_PAIRS) revert TreeFull();
        (uint256 pair, bytes32 newRoot) = _tree.push(_hash(left, right), _hash);
        pairCount = pair + 1;
        root = newRoot;
        isRoot[newRoot] = true;
        emit Notes(pair, left, right);
    }

    function _field(bytes32 v) private pure returns (bytes32) {
        if (uint256(v) >= P) revert NotAField();
        return v;
    }

    function _hash(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return bytes32(PoseidonT3.hash([uint256(a), uint256(b)]));
    }

    // --------------------------------------------------------------------------------------------- limits and payments

    /// @dev Room grows back by one cap per hour. Deposits give exit room back and sells give buy room back, so depositing and
    /// withdrawing in a circle uses up nothing. A sell gives no exit room back: with it, false proofs could buy and sell for room without end.
    /// So somebody who moves a pool with their own money can use up an hour of exits for the cost of the trades. Tokens leave without a limit.
    function _cap(uint256 heldEth) private pure returns (uint256) {
        return heldEth / 4 > HOURLY_ETH ? heldEth / 4 : HOURLY_ETH;
    }

    function _room(Bucket storage b, uint256 cap) private view returns (uint256) {
        uint256 room = b.room + (cap * (block.timestamp - b.at)) / 1 hours;
        return room > cap ? cap : room;
    }

    function _refill(Bucket storage b) private returns (uint256 room) {
        room = _room(b, _cap(held[ETH]));
        b.at = uint64(block.timestamp);
    }

    function _refund(Bucket storage b, uint256 amount) private {
        uint256 cap = _cap(held[ETH]);
        uint256 room = _room(b, cap) + amount;
        b.room = uint128(room > cap ? cap : room);
        b.at = uint64(block.timestamp);
    }

    /// @dev With a full tree a note can only leave whole, so the hourly limit would lock large ones in. It ends there.
    function _takeExit(uint256 amount, uint256 heldBefore) private {
        if (amount == 0 || pairCount == MAX_PAIRS) return;
        uint256 room = _room(_exits, _cap(heldBefore));
        if (amount > room) revert ExitLimit(room);
        _exits = Bucket(uint128(room - amount), uint64(block.timestamp));
    }

    function _isSize(uint256 amount) private pure returns (bool) {
        return amount == SMALL || amount == MEDIUM || amount == LARGE;
    }

    function _checkFee(uint256 fee, address feeTo) private view {
        if (fee > MAX_FEE || (fee > 0 && (feeTo == address(0) || feeTo == address(this)))) revert BadFee();
    }

    function _checkReceiver(address to) private view {
        if (to == address(0) || to == address(this) || to == address(poolManager)) revert BadReceiver();
    }

    function _pay(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }
}
