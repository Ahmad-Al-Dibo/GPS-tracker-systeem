// Allowlist van dev-commando's: de ENIGE plek die bepaalt wat er op de
// server uitgevoerd mag worden. De terminal typt een id + argumenten; deze
// module bouwt daar een veilig (geen shell!) execFile-argument uit en levert
// tegelijk de uitleg/voorbeeld voor de commando-popup in de UI.
//
// Bewust geen vrije shell: dat zou iedereen met een unlock de server kapot
// kunnen laten maken. Alleen deze vaste commando's, met strikte argument-
// validatie (geen shell-interpolatie mogelijk).

export type DevCommand = {
  id: string;
  title: string;
  description: string;
  example: string;
  /** Werkt alleen op de Linux-server (productie), niet op Windows-dev. */
  linuxOnly: boolean;
  /** Bouwt het uitvoerbaar met gevalideerde argumenten. */
  build: (args: string[]) => { file: string; args: string[] } | { error: string };
};

const ALLOWED_SERVICES = ["gps-web", "gps-tcp", "gps-jobs", "nginx"];

function parseCount(args: string[], max = 500): number | null {
  if (args.length === 0) return null; // default
  if (args.length !== 1 || !/^\d{1,3}$/.test(args[0])) return null;
  const n = Number(args[0]);
  if (n < 1 || n > max) return null;
  return n;
}

export const DEV_COMMANDS: DevCommand[] = [
  {
    id: "status",
    title: "Dienstenstatus",
    description:
      "Toont of gps-web (de website), gps-tcp (de GPS-ontvanger) en gps-jobs (achtergrondtaken) draaien, met de laatste logregels.",
    example: "status",
    linuxOnly: true,
    build: () => ({
      file: "systemctl",
      args: ["status", "gps-web", "gps-tcp", "gps-jobs", "--no-pager", "-n", "15"],
    }),
  },
  {
    id: "health",
    title: "API-healthcheck",
    description:
      "Vraagt de healthcheck van de website op: bereikbaarheid, database en GPS-verbinding in één JSON-antwoord.",
    example: "health",
    linuxOnly: false,
    build: () => ({ file: "curl", args: ["-sS", "-m", "10", "http://127.0.0.1:3000/api/health"] }),
  },
  {
    id: "disk",
    title: "Schijfgebruik",
    description: "Hoeveel schijfruimte is er nog op de server (inclusief backups en logs).",
    example: "disk",
    linuxOnly: true,
    build: () => ({ file: "df", args: ["-h", "/"] }),
  },
  {
    id: "memory",
    title: "Geheugengebruik",
    description: "Vrij/bruto RAM en swap — handig als de server traag reageert.",
    example: "memory",
    linuxOnly: true,
    build: () => ({ file: "free", args: ["-m"] }),
  },
  {
    id: "uptime",
    title: "Uptime en load",
    example: "uptime",
    description: "Hoe lang de server al draait en hoe druk de processoren zijn (load average).",
    linuxOnly: true,
    build: () => ({ file: "uptime", args: [] }),
  },
  {
    id: "logs",
    title: "Logregels van een dienst",
    description:
      "De laatste logregels van één dienst. Diensten: gps-web, gps-tcp, gps-jobs, nginx. Aantal regels is optioneel (1-500, standaard 50).",
    example: "logs gps-web 50",
    linuxOnly: true,
    build: (args) => {
      const service = args[0];
      if (!service || !ALLOWED_SERVICES.includes(service)) {
        return {
          error: `Geef een dienst aan: ${ALLOWED_SERVICES.join(", ")} (bijv. "logs gps-web 50")`,
        };
      }
      const count = parseCount(args.slice(1)) ?? 50;
      return {
        file: "journalctl",
        args: ["-u", service, "-n", String(count), "--no-pager"],
      };
    },
  },
  {
    id: "errors",
    title: "Alleen fouten uit de logs",
    description:
      "Toont alleen fout- en waarschuwingsregels van de hele server (prioriteit error/waarschuwing). Aantal regels optioneel (1-500, standaard 30).",
    example: "errors 30",
    linuxOnly: true,
    build: (args) => {
      const count = parseCount(args) ?? 30;
      return { file: "journalctl", args: ["-p", "err", "-n", String(count), "--no-pager"] };
    },
  },
  {
    id: "ports",
    title: "Open netwerkpoorten",
    description:
      "Welke poorten luisteren op de server (o.a.443 voor HTTPS en de interne webpoort) en door welk proces.",
    example: "ports",
    linuxOnly: true,
    build: () => ({ file: "ss", args: ["-ltnp"] }),
  },
  {
    id: "processes",
    title: "Zwaarste processen",
    description: "De tien processen met het hoogste CPU-gebruik — nuttig om vastlopers te vinden.",
    example: "processes",
    linuxOnly: true,
    build: () => ({ file: "ps", args: ["aux", "--sort=-%cpu"] }),
  },
  {
    id: "node-version",
    title: "Node.js-versie",
    description: "De versie van Node.js waarop de website draait. Werkt overal (ook lokaal).",
    example: "node-version",
    linuxOnly: false,
    build: () => ({ file: "node", args: ["--version"] }),
  },
];

export function findCommand(id: string): DevCommand | undefined {
  return DEV_COMMANDS.find((c) => c.id === id);
}

/** Publieke weergave voor de UI (zonder build-functie). */
export function commandList() {
  return DEV_COMMANDS.map(({ id, title, description, example, linuxOnly }) => ({
    id,
    title,
    description,
    example,
    linuxOnly,
  }));
}
