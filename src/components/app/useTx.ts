"use client";

import { useCallback, useState } from "react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { explain, precheck, waitForReceipt } from "@/lib/client";

export type TxState = { step: "idle" | "wallet" | "mining" | "done" | "error"; hash?: string; message?: string };

/** One wallet transaction at a time. A call to a contract is tried on the chain first, so a refusal shows up before the wallet opens. */
export function useTx() {
  const { address, sendTransaction } = useWallet();
  const [state, setState] = useState<TxState>({ step: "idle" });
  const run = useCallback(
    async (to: string | undefined, data: string, value?: bigint): Promise<{ contractAddress: string | null; hash: string; blockNumber: number } | null> => {
      setState({ step: "wallet" });
      let hash = "";
      try {
        if (to && address) await precheck(address, to, data, value ? `0x${value.toString(16)}` : undefined);
        hash = await sendTransaction({ ...(to ? { to } : {}), data, ...(value ? { value } : {}) });
        setState({ step: "mining", hash });
        const r = await waitForReceipt(hash);
        if (!r.ok) {
          setState({ step: "error", hash, message: "The transaction was mined but refused. No ETH moved, apart from gas." });
          return null;
        }
        setState({ step: "done", hash });
        return { contractAddress: r.contractAddress, hash, blockNumber: r.blockNumber };
      } catch (e) {
        setState({ step: "error", ...(hash ? { hash } : {}), message: explain(e) });
        return null;
      }
    },
    [address, sendTransaction],
  );
  return { state, run, busy: state.step === "wallet" || state.step === "mining" };
}
