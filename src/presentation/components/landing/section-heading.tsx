export function SectionHeading({
  eyebrow,
  title,
  tone,
  align = "left",
  id,
}: {
  eyebrow?: string;
  title: string;
  tone: "dark" | "light";
  align?: "left" | "center";
  id?: string;
}) {
  const dark = tone === "dark";
  return (
    <div className={align === "center" ? "text-center" : undefined}>
      {eyebrow && <p className={`text-xs uppercase tracking-[0.2em] ${dark ? "text-dark-muted" : "text-light-muted"}`}>{eyebrow}</p>}
      <h2 id={id} className={`mt-3 text-2xl leading-[1.1] sm:text-3xl lg:text-4xl ${dark ? "text-on-dark-canvas" : "text-on-light-canvas"}`}>
        {title}
      </h2>
    </div>
  );
}
