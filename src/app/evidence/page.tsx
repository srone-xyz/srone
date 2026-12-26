import { CopyButton } from "@/components/site/CopyButton";
import { PageHead } from "@/components/site/PageHead";
import { BRAND, explorerAddress, explorerTx } from "@/config/brand";
import { DEPLOYED, EVIDENCE_TXS, LIBRARIES, PONS, VAULT_ADDRESS, VERIFIER_ADDRESS, vaultLive } from "@/config/contracts";
import { CHECKED_ON, LINKING, NOT_RUN, RUN } from "@/config/evidence";
import creation from "@/lib/contracts/creation.json";
import { RISK, STATUS } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = "What was tested, what was not, and the addresses and checksums to compare it with.";
export const metadata = pageMeta({ path: "/evidence", title: `Evidence | ${BRAND.name}`, description: LEDE });

const Address = ({ a }: { a: string }) => <span className="flex min-w-0 items-center justify-end gap-1"><a className="sv-hash sv-link" href={explorerAddress(a)} target="_blank" rel="noreferrer">{a}</a><CopyButton text={a} label="Copy address" /></span>;

export default function Page() {
  return (
    <div className="sv-page">
      <PageHead lines={["Tested,", "and not tested."]} lede={LEDE} />
      <div className="sv-stack">
        <p className="sv-note warn">{STATUS()} {RISK}</p>
        <section className="sv-card" id="run"><h2>What was run</h2><p className="mt-1 text-soft">By us, on {CHECKED_ON}. Each command is in the repository.</p>
          <ul className="sv-list mt-3">{RUN.map((r) => <li key={r.what} className="max-md:flex-col"><span className="min-w-0"><b>{r.what}</b><small className="sv-hash">{r.how}</small></span><span className="md:max-w-[50%] md:text-right">{r.result}</span></li>)}</ul>
        </section>
        <section className="sv-card" id="linking"><h2>How often could a program tell who it was?</h2><p className="mt-1 text-soft">{LINKING.on}. {LINKING.setting}</p>
          <ul className="sv-list mt-3">{LINKING.rows.map((r) => <li key={r.what} className="max-md:flex-col"><b>{r.what}</b><span className="md:text-right">{r.open} from public data<small>{r.inside} with what our server and relayer see{r.blind ? `; blind guessing: ${r.blind}` : ""}</small></span></li>)}</ul>
          <p className="mt-3">{LINKING.meaning}</p><p className="sv-hash mt-2 text-soft">{LINKING.how}</p>
        </section>
        <section className="sv-card pink"><h2>What was not done</h2><ul className="mt-3 grid list-disc gap-2 pl-5">{NOT_RUN.map((n) => <li key={n}>{n}</li>)}</ul></section>
        <section className="sv-card"><h2>Contracts</h2>
          {vaultLive() ? (
            <ul className="sv-list mt-3">
              <li className="max-md:flex-col"><b>SroneVault</b><Address a={VAULT_ADDRESS} /></li>
              {VERIFIER_ADDRESS ? <li className="max-md:flex-col"><b>SroneSpendVerifier</b><Address a={VERIFIER_ADDRESS} /></li> : null}
              {Object.entries(LIBRARIES).map(([n, a]) => <li key={n} className="max-md:flex-col"><b>{n}</b><Address a={a} /></li>)}
              {DEPLOYED.deployTx ? <li className="max-md:flex-col"><b>Deployment</b><a className="sv-hash sv-link" href={explorerTx(DEPLOYED.deployTx)} target="_blank" rel="noreferrer">{DEPLOYED.deployTx}</a></li> : null}
            </ul>
          ) : <p className="mt-2">None is deployed. An address that somebody gives you as ours is false until it stands here.</p>}
          <h3 className="mt-7">Contracts of others that the vault uses</h3>
          <ul className="sv-list mt-2">{([["Uniswap v4 PoolManager", PONS.poolManager], ["Pons curve factory", PONS.curveFactory], ["Pons instant factory", PONS.instantFactory]] as const).map(([n, a]) => <li key={n} className="max-md:flex-col"><b>{n}</b><Address a={a} /></li>)}</ul>
        </section>
        <section className="sv-card"><h2>Checksums of the creation code</h2><p className="mt-1 text-soft">sha256, printed again by <span className="sv-hash">node scripts/contracts-artifacts.mjs --check</span></p>
          <ul className="sv-list mt-3">{creation.map((c) => <li key={c.name} className="max-md:flex-col max-md:!gap-1"><b>{c.name}</b><span className="sv-hash min-w-0 md:text-right">{c.sha256}</span></li>)}</ul>
        </section>
        <section className="sv-card"><h2>Team transactions</h2>{EVIDENCE_TXS.length ? <ul className="sv-list mt-3">{EVIDENCE_TXS.map((t) => <li key={t.hash} className="max-md:flex-col"><span>{t.what}</span><a className="sv-hash sv-link" href={explorerTx(t.hash)} target="_blank" rel="noreferrer">{t.hash}</a></li>)}</ul> : <p className="mt-2">None on the real chain yet.</p>}</section>
        <p className="text-soft">The same as data: <a className="sv-link" href="/api/proof">/api/proof</a></p>
      </div>
    </div>
  );
}
