import Link from "next/link";

type AgendaTab = "calendario" | "estaciones";

export function AgendaTabs({ current, staff = false }: { current: AgendaTab; staff?: boolean }) {
  const tabs = [
    { id: "calendario", label: "Calendario", href: staff ? "/panel/mi-calendario?vista=dia" : "/panel?vista=dia" },
    { id: "estaciones", label: staff ? "Estación" : "Estaciones de hoy", href: staff ? "/panel/mi-silla" : "/panel" },
  ];
  return (
    <nav aria-label="Agenda y estaciones" className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-dark-outline bg-dark-canvas p-1 text-on-dark-canvas sm:mb-6">
      {tabs.map(tab => (
        <Link key={tab.id} href={tab.href} aria-current={current === tab.id ? "page" : undefined}
          className={`flex min-h-12 items-center justify-center rounded-md px-3 text-center font-semibold focus-visible:outline-2 focus-visible:outline-gold ${current === tab.id ? "bg-gold text-on-gold" : "hover:bg-dark-elevated"}`}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
