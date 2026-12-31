import Link from "next/link";
import {FolderSearch} from "lucide-react";

export default function NotFound(){
  return <main id="main" className="shell narrow"><section className="panel stack">
    <FolderSearch size={32} aria-hidden="true"/><p className="eyebrow">PAGE NOT FOUND</p>
    <h1>This link is no longer available.</h1>
    <p>The page may have been removed, or the repository or snapshot may be unavailable to your account.</p>
    <Link className="button" href="/dashboard">Back to repositories</Link>
    <Link href="/">Go to home page</Link>
  </section></main>;
}
