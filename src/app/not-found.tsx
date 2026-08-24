import Link from "next/link";

export default function NotFoundPage() {
  return (
    <main className="error-page">
      <section className="error-card">
        <p className="eyebrow">404</p>
        <h1>Esta pantalla no existe</h1>
        <Link href="/">Volver al estudio MIDI</Link>
      </section>
    </main>
  );
}
