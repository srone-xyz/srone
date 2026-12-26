import Link from "next/link";
export default function NotFound() {
  return <div className="sv-page"><h1>Nothing here.</h1><p className="lede">This page does not exist, or not any more.</p><p className="mt-7"><Link className="sv-go" href="/">To the start</Link></p></div>;
}
