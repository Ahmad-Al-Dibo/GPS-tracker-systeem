// Home — landing page (Industrial Dark, matcht het app-thema)
import Link from "next/link";
import { ParallaxStarsBackground } from "@/components/parallax-stars";
import { BentoCard } from "@/components/bento-card";
import {
  AntennaIcon,
  BellIcon,
  CarSilhouette,
  CarStrokeIcon,
  ChartIcon,
  CheckIcon,
  MapIcon,
  MapPinIcon,
  SlidersIcon,
  TruckSilhouette,
  VanSilhouette,
} from "@/components/landing-icons";

const FEATURES = [
  {
    icon: MapPinIcon,
    title: "Live GPS-tracking",
    description:
      "Bekijk de actuele voertuiglocaties op een interactieve kaart en volg voertuigbewegingen vanuit één overzicht."
  },
  {
    icon: SlidersIcon,
    title: "Configureerbare regels",
    description:
      "Stel eigen voorwaarden in voor voertuiggedrag, locaties, snelheid en andere relevante gebeurtenissen."
  },
  {
    icon: BellIcon,
    title: "Automatische meldingen",
    description:
      "Ontvang meldingen wanneer ingestelde voorwaarden worden geactiveerd of afwijkende situaties optreden."
  },
  {
    icon: MapIcon,
    title: "Interactieve kaart",
    description:
      "Bekijk voertuigen, locaties en relevante geografische informatie op een centrale kaart."
  },
  {
    icon: ChartIcon,
    title: "Rapportages en inzichten",
    description:
      "Analyseer voertuigactiviteiten en historische gegevens om beter onderbouwde beslissingen te nemen."
  },
  {
    icon: CarStrokeIcon,
    title: "Voertuigbeheer",
    description:
      "Beheer uw voertuigen en bijbehorende informatie vanuit een centrale en overzichtelijke omgeving."
  }
];

const BENEFITS = [
  {
    icon: MapIcon,
    title: "Centraal beheer",
    description: "Alle voertuiggegevens op één plek."
  },
  {
    icon: BellIcon,
    title: "Sneller reageren",
    description: "Signaleer relevante gebeurtenissen met meldingen."
  },
  {
    icon: ChartIcon,
    title: "Meer inzicht",
    description: "Gebruik actuele en historische voertuiggegevens."
  },
  {
    icon: SlidersIcon,
    title: "Flexibele configuratie",
    description: "Stem regels af op uw eigen bedrijfsprocessen."
  }
];

export default function HomePage() {
  return (
    <ParallaxStarsBackground fill speed={0.7} starOpacity={0.55}>
      <main className="relative min-h-screen text-zinc-100">
        {/* Header */}
        <header className="sticky top-0 z-50 border-b border-zinc-800/70 bg-[#09090B]/85 backdrop-blur-lg">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
            <Link href="/" className="flex items-center gap-3">
              <span className="home-brand-mark flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-sm">
                <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
                  <path
                    d="M18 33s11-10.2 11-19A11 11 0 0 0 7 14c0 8.8 11 19 11 19Z"
                    fill="currentColor"
                  />
                  <circle cx="18" cy="14" r="4" fill="#10203a" />
                  <path
                    d="M25 5a13 13 0 0 1 6 6M27 1a18 18 0 0 1 8 8"
                    stroke="#60a5fa"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <div>
                <span className="block text-base font-bold text-white">
                  GPS Manager
                </span>
                <span className="block text-xs text-zinc-400">
                  Smart Fleet Management
                </span>
              </div>
            </Link>

            <nav className="hidden items-center gap-8 text-sm font-medium text-zinc-400 md:flex">
              <a href="#features" className="transition-colors hover:text-white">
                Functionaliteiten
              </a>
              <a href="#how-it-works" className="transition-colors hover:text-white">
                Hoe het werkt
              </a>
              <a href="#benefits" className="transition-colors hover:text-white">
                Voordelen
              </a>
            </nav>

            <Link
              href="/login"
              className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500"
            >
              Inloggen →
            </Link>
          </div>
        </header>

        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:px-8 lg:py-28">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-2 text-sm font-medium text-blue-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                Slimmer beheer van uw wagenpark
              </span>

              <h1 className="mt-6 text-4xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl lg:text-6xl">
                Uw volledige wagenpark.
                <span className="block text-blue-400">Altijd in beeld.</span>
              </h1>

              <p className="mt-6 max-w-xl text-lg leading-8 text-zinc-400">
                Beheer en monitor uw voertuigen vanuit één centraal platform. Volg
                locaties live, analyseer voertuigbewegingen, configureer
                automatische meldingen en behoud volledige controle over uw
                wagenpark.
              </p>

              <div className="mt-9 flex flex-col gap-4 sm:flex-row">
                <Link
                  href="/login"
                  className="rounded-xl bg-blue-600 px-8 py-4 text-center font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 hover:bg-blue-500"
                >
                  Naar het dashboard →
                </Link>
                <a
                  href="#features"
                  className="rounded-xl border border-zinc-700 bg-zinc-900/60 px-8 py-4 text-center font-semibold text-zinc-200 transition hover:border-blue-500/50 hover:text-white"
                >
                  Ontdek de mogelijkheden
                </a>
              </div>

              <div className="mt-10 flex flex-wrap gap-x-8 gap-y-4 text-sm text-zinc-400">
                <span className="flex items-center gap-2">
                  <CheckIcon className="h-4 w-4 text-emerald-500" />
                  Centraal voertuigbeheer
                </span>
                <span className="flex items-center gap-2">
                  <CheckIcon className="h-4 w-4 text-emerald-500" />
                  Realtime monitoring
                </span>
                <span className="flex items-center gap-2">
                  <CheckIcon className="h-4 w-4 text-emerald-500" />
                  Automatische alerts
                </span>
              </div>
            </div>

            {/* Dashboard Preview */}
            <div className="relative">
              <div className="absolute -inset-5 rounded-3xl bg-white/10 blur-3xl" />

              <div className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-[#0F0F12] shadow-2xl shadow-black/60">
                <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
                  <div>
                    <p className="font-bold text-white">Fleet Overview</p>
                    <p className="text-xs text-zinc-500">Voertuigoverzicht</p>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-500">
                    ● Systeem actief
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3 p-5">
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                    <p className="text-xs text-zinc-500">Voertuigen</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-white">24</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                    <p className="text-xs text-zinc-500">Online</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-emerald-500">21</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
                    <p className="text-xs text-zinc-500">Meldingen</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-orange-500">03</p>
                  </div>
                </div>

                <div className="relative mx-5 mb-5 flex h-64 items-center justify-center overflow-hidden rounded-xl border border-zinc-800 bg-[#0A0A0C]">
                  <div
                    className="absolute inset-0 opacity-60"
                    style={{
                      backgroundImage:
                        "linear-gradient(90deg, rgba(63,63,70,.35) 1px, transparent 1px), linear-gradient(rgba(63,63,70,.35) 1px, transparent 1px)",
                      backgroundSize: "35px 35px"
                    }}
                  />
                  <div className="absolute left-0 top-1/3 h-2 w-full rotate-[-12deg] bg-zinc-700/60 shadow" />
                  <div className="absolute left-1/4 top-0 h-full w-2 rotate-[20deg] bg-zinc-700/60 shadow" />
                  <div className="absolute right-1/4 top-0 h-full w-2 rotate-[-25deg] bg-zinc-700/60 shadow" />

                  <div className="relative z-10 flex flex-col items-center">
                    <VanSilhouette className="h-12 w-20" color="#4ade80" />
                    <span className="mt-2 rounded-lg border border-zinc-700 bg-[#18181B] px-3 py-1 text-xs font-semibold text-white shadow">
                      Voertuig #001
                    </span>
                  </div>

                  <span className="absolute left-1/4 top-1/4">
                    <TruckSilhouette className="h-10 w-16" color="#38bdf8" />
                  </span>
                  <span className="absolute bottom-1/4 right-1/4">
                    <CarSilhouette className="h-9 w-14" color="#64748b" />
                  </span>

                  <span className="absolute bottom-3 right-3 rounded-lg bg-black/60 px-3 py-1 text-xs text-zinc-400 backdrop-blur-sm">
                    Kaartvoorbeeld
                  </span>
                </div>

                <div className="space-y-3 px-5 pb-5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold text-zinc-200">
                      Recente activiteit
                    </span>
                    <span className="text-xs text-zinc-500">Voorbeelddata</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
                    <div className="flex items-center gap-3">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      <span className="text-sm text-zinc-300">
                        Voertuig #001 · Online
                      </span>
                    </div>
                    <span className="text-xs text-zinc-500">Actief</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
                    <div className="flex items-center gap-3">
                      <span className="h-2.5 w-2.5 rounded-full bg-orange-500" />
                      <span className="text-sm text-zinc-300">
                        Voertuig #014 · Alert
                      </span>
                    </div>
                    <span className="text-xs text-zinc-500">Controleer</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section
          id="features"
          className="border-y border-zinc-800/70 bg-[#0B0B0E]/80 py-20"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-sm font-bold uppercase tracking-wider text-blue-400">
                Functionaliteiten
              </span>
              <h2 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Alles wat u nodig heeft voor efficiënt vlootbeheer
              </h2>
              <p className="mt-4 text-zinc-400">
                Eén platform voor voertuigtracking, configuratie, monitoring en
                inzicht in uw wagenpark.
              </p>
            </div>

            <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <BentoCard
                    key={feature.title}
                    className="rounded-3xl border border-zinc-800 bg-[#0F0F12] p-7"
                    glowColor="59, 130, 246"
                    particleCount={8}
                  >
                    <div className="relative z-10">
                      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10 text-blue-400">
                        <Icon className="h-6 w-6" />
                      </span>
                      <h3 className="mt-5 text-lg font-bold text-white">
                        {feature.title}
                      </h3>
                      <p className="mt-3 text-sm leading-7 text-zinc-400">
                        {feature.description}
                      </p>
                    </div>
                  </BentoCard>
                );
              })}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 lg:grid-cols-2">
              <div>
                <span className="text-sm font-bold uppercase tracking-wider text-blue-400">
                  Hoe het werkt
                </span>
                <h2 className="mt-3 text-3xl font-bold text-white sm:text-4xl">
                  Van voertuigdata naar direct inzicht
                </h2>
                <p className="mt-5 leading-8 text-zinc-400">
                  GPS Manager brengt voertuiggegevens samen in één overzichtelijk
                  platform. Zo kunt u sneller reageren op gebeurtenissen en houdt
                  u grip op uw volledige wagenpark.
                </p>

                <div className="mt-8 space-y-7">
                  {[
                    {
                      number: "01",
                      title: "Voertuigen verbinden",
                      description:
                        "Verbind uw GPS-apparaten en koppel de voertuigen aan uw beheeromgeving."
                    },
                    {
                      number: "02",
                      title: "Monitoren en configureren",
                      description:
                        "Bekijk locaties en stel regels en meldingen in op basis van uw bedrijfsbehoeften."
                    },
                    {
                      number: "03",
                      title: "Analyseren en optimaliseren",
                      description:
                        "Gebruik historische gegevens en rapportages om activiteiten inzichtelijk te maken."
                    }
                  ].map((step) => (
                    <div key={step.number} className="flex gap-5">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-600 font-mono font-bold text-white">
                        {step.number}
                      </div>
                      <div>
                        <h3 className="font-bold text-white">{step.title}</h3>
                        <p className="mt-2 text-sm leading-6 text-zinc-400">
                          {step.description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <BentoCard
                className="rounded-3xl border border-zinc-800 bg-[#0F0F12] p-8 shadow-xl shadow-black/40"
                glowColor="59, 130, 246"
                particleCount={8}
              >
                <div className="relative z-10">
                  <h3 className="text-xl font-bold text-white">
                    Een centraal overzicht
                  </h3>
                  <p className="mt-2 text-sm text-zinc-500">
                    Alle belangrijke onderdelen van uw wagenparkbeheer bij elkaar.
                  </p>

                  <div className="mt-8 space-y-4">
                    {[
                      { label: "GPS-apparaten", value: "Locatiegegevens", Icon: AntennaIcon },
                      { label: "Tracking", value: "Voertuigbewegingen", Icon: MapPinIcon },
                      { label: "Regelengine", value: "Voorwaarden en acties", Icon: SlidersIcon },
                      { label: "Notificaties", value: "Automatische alerts", Icon: BellIcon },
                      { label: "Rapportages", value: "Historische inzichten", Icon: ChartIcon }
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 p-4"
                      >
                        <div className="flex items-center gap-4">
                          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
                            <item.Icon className="h-5 w-5" />
                          </span>
                          <div>
                            <p className="text-sm font-bold text-white">
                              {item.label}
                            </p>
                            <p className="text-xs text-zinc-500">{item.value}</p>
                          </div>
                        </div>
                        <CheckIcon className="h-4 w-4 text-emerald-500" />
                      </div>
                    ))}
                  </div>
                </div>
              </BentoCard>
            </div>
          </div>
        </section>

        {/* Benefits */}
        <section
          id="benefits"
          className="border-y border-zinc-800/70 bg-[#0B0B0E]/80 py-20 text-white"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
              <div>
                <span className="text-sm font-bold uppercase tracking-wider text-blue-400">
                  Waarom GPS Manager?
                </span>
                <h2 className="mt-3 text-3xl font-bold sm:text-4xl">
                  Meer controle. Meer overzicht. Betere beslissingen.
                </h2>
                <p className="mt-5 leading-8 text-zinc-400">
                  Een goed beheerd wagenpark begint met betrouwbare informatie.
                  GPS Manager helpt u voertuigactiviteiten centraal te beheren,
                  relevante gebeurtenissen te signaleren en operationele processen
                  inzichtelijk te maken.
                </p>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                {BENEFITS.map((benefit) => {
                  const Icon = benefit.icon;
                  return (
                    <BentoCard
                      key={benefit.title}
                      className="rounded-3xl border border-zinc-800 bg-[#0F0F12] p-6"
                      glowColor="59, 130, 246"
                      particleCount={8}
                    >
                      <div className="relative z-10">
                        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
                          <Icon className="h-5 w-5" />
                        </span>
                        <h3 className="mt-4 font-bold">{benefit.title}</h3>
                        <p className="mt-2 text-sm leading-6 text-zinc-400">
                          {benefit.description}
                        </p>
                      </div>
                    </BentoCard>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="relative overflow-hidden px-4 py-24 sm:px-6">
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute left-1/2 top-0 h-64 w-[42rem] -translate-x-1/2 rounded-full bg-blue-600/25 blur-3xl" />
            <div className="absolute bottom-0 left-1/4 h-48 w-72 rounded-full bg-blue-500/15 blur-3xl" />
            <div className="absolute bottom-0 right-1/4 h-48 w-72 rounded-full bg-white/5 blur-3xl" />
          </div>

          <div className="relative mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-blue-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-400" />
              Klaar wanneer u dat bent
            </span>
            <h2 className="mt-6 text-3xl font-extrabold sm:text-4xl">
              Klaar om uw wagenpark slimmer te beheren?
            </h2>
            <p className="mx-auto mt-5 max-w-2xl leading-7 text-zinc-400">
              Krijg toegang tot uw centrale GPS-beheeromgeving en houd uw
              voertuigen en activiteiten overzichtelijk bij.
            </p>

            <div className="mt-10 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Link
                href="/login"
                className="rounded-xl bg-blue-600 px-9 py-4 font-bold text-white shadow-lg shadow-blue-600/30 transition hover:-translate-y-0.5 hover:bg-blue-500"
              >
                Ga naar het dashboard →
              </Link>
              <a
                href="#features"
                className="rounded-xl border border-zinc-700 bg-zinc-900/60 px-9 py-4 font-semibold text-zinc-200 transition hover:border-blue-500/50 hover:text-white"
              >
                Bekijk de functionaliteiten
              </a>
            </div>

            <div className="mt-12 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-xs text-zinc-500">
              <span className="flex items-center gap-1.5">
                <CheckIcon className="h-3.5 w-3.5 text-emerald-500" />
                Realtime GPS
              </span>
              <span className="flex items-center gap-1.5">
                <CheckIcon className="h-3.5 w-3.5 text-emerald-500" />
                Automatische meldingen
              </span>
              <span className="flex items-center gap-1.5">
                <CheckIcon className="h-3.5 w-3.5 text-emerald-500" />
                Rapportages
              </span>
              <span className="flex items-center gap-1.5">
                <CheckIcon className="h-3.5 w-3.5 text-emerald-500" />
                Geofences
              </span>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="border-t border-zinc-800/70 bg-[#09090B]/85 backdrop-blur-lg">
          <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white">
                <MapPinIcon className="h-5 w-5" />
              </span>
              <div>
                <p className="font-bold text-white">GPS Manager</p>
                <p className="text-xs text-zinc-500">Smart Fleet Management</p>
              </div>
            </div>

            <p className="text-sm text-zinc-500">
              © {new Date().getFullYear()} GPS Manager. Alle rechten voorbehouden.
              <span className="mx-2 text-zinc-700">·</span>
              Ontwikkeld door{" "}
              <a
                href="https://www.linkedin.com/in/ahmadaldibo"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-400 transition-colors hover:text-blue-300"
              >
                Ahmad-Al-Dibo
              </a>
            </p>

            <Link
              href="/login"
              className="text-sm font-semibold text-blue-400 transition-colors hover:text-blue-300"
            >
              Inloggen →
            </Link>
          </div>
        </footer>
      </main>
    </ParallaxStarsBackground>
  );
}
