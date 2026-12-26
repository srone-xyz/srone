export function PageHead({ lines, lede }: { lines: string[]; lede: string }) {
  return (
    <header className="mb-9">
      <h1 className="sv-lines" data-reveal>{lines.map((l) => <span key={l}><i>{l}</i></span>)}</h1>
      <p className="lede">{lede}</p>
    </header>
  );
}
