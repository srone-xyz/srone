"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <div className="sv-page"><h1>That broke.</h1><p className="lede">The page ran into an error. Your key and your notes are not affected.</p><p className="mt-7"><button type="button" className="sv-go" onClick={reset}>Try again</button></p></div>;
}
