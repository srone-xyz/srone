/* What was really run, with numbers. Updated by hand after each full run; every line names the command that repeats it. */
export const CHECKED_ON = "26 December 2026";
export const RUN: { what: string; result: string; how: string }[] = [
  { what: "Circuit tests", result: "23 of 23 passed", how: "cd circuits && nargo test" },
  { what: "Contract tests", result: "52 of 52 passed: 34 rules and attacks, 12 with real proofs, 5 on how fast a broken vault could be emptied, 1 random campaign of 9,000 calls", how: "cd contracts && forge test --no-match-contract Fork" },
  { what: "Contract against the real pools", result: "4 of 4 passed, on a copy of Robinhood Chain with five Pons tokens", how: "FORK=true forge test --match-contract Fork --fork-url <rpc>" },
  { what: "Deliberate mistakes", result: "24 mistakes put into the contract one by one. The tests noticed 23 at first; one test was added, and now they notice all 24", how: "done by hand, not in the repository" },
  { what: "Full cycle with real proofs", result: "23 of 23 passed for one instant and one graduated token: deposit, buy, sell, shared exit, leaving alone, and refused attacks", how: "npx tsx --conditions=react-server scripts/fork-cycle.mts" },
  { what: "The site in a browser", result: "41 of 41 passed: key file, deposit, buy, sell, shared exit, a relayer whose answer is lost, leaving without the relayer, recovery from the file", how: "npm run e2e" },
  { what: "The relayer under load", result: "24 of 24 passed on a copy of the chain: 50 requests at once, a gap in the numbers, a stuck transaction, a gas price jump, a restart, transactions that fail on the chain, the daily limit. In each case withdrawals with an ordinary wallet kept working", how: "npx tsx --conditions=react-server scripts/relayer-load.mts" },
  { what: "People who make the relayer pay", result: "9 of 9 passed: at most 4 failures a day for a visitor, 20 for a network block, waiting places included, two tries for a shared exit, and never more than the daily limit", how: "PART=abuse npx tsx --conditions=react-server scripts/relayer-load.mts" },
  { what: "Site code", result: "132 of 132 tests passed", how: "npm test" },
  { what: "Deployment on the copy", result: "41 of 41 checks passed; a false owner was noticed", how: "npm run verify-deployment" },
  { what: "Deployment on the real chain", result: "All checks passed: the six contracts are exactly the code in this repository, with the limits shown on this site", how: "npm run verify-deployment" },
];
export const NOT_RUN: string[] = [
  "Nobody outside the team has reviewed the contract, the circuit or the site.",
  "The contracts are on the real chain, but no deposit, trade or withdrawal had run there on this day. All money in the tests was test money on a copy.",
  "No proof was made on a phone, and no other browser than Chrome on a Mac was tried.",
  "No real wallet extension was used; the tests answer in place of one.",
  "The proof system itself (Barretenberg) and Noir were used as published, not checked by us.",
  "The relayer was tried under load only on a copy of the chain, with its store in memory, and not against real attack traffic.",
];

/** Simulated users, not real ones. scripts/linking.mts, seeds 2612 to 2615. */
export const LINKING = {
  on: CHECKED_ON,
  how: "npx tsx scripts/linking.mts <token> <token> <token>",
  setting: "Forty simulated users, not real ones, in four runs of ten, on a copy of Robinhood Chain with real proofs. They behave in an ordinary way: some wait only minutes, most sell exactly what they bought, and four of ten withdraw to the wallet that paid in. Then a program guesses whose deposit was behind each step.",
  rows: [
    { what: "Trades", open: "65 of 104 (63%)", inside: "89 of 104 (86%)", blind: "22%" },
    { what: "Withdrawals", open: "33 of 40 (83%)", inside: "36 of 40 (90%)", blind: "19%" },
    { what: "Withdrawals to a new wallet", open: "10 of 17 (59%)", inside: "13 of 17 (76%)", blind: "" },
  ],
  meaning: "The vault makes the link less certain, not secret. The program knows how such users usually behave. Real users can be easier or harder to recognise, and a better program would find more.",
};
