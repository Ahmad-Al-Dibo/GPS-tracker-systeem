"use client";

// Rondleiding: korte popup-stappen voor niet-technische gebruikers.
// Wordt één keer per browser getoond (localStorage gps-tour-done), direct
// nadat de2FA-setup is afgerond of overgeslagen.
import { useState } from "react";
import { Modal } from "@/components/modal";

export const TOUR_STORAGE_KEY = "gps-tour-done";

type TourStep = { title: string; body: React.ReactNode };

const STEPS: TourStep[] = [
  {
    title: "Welkom bij GPS Manager",
    body: (
      <>
        Dit is uw <strong>startpagina</strong>. U ziet in één oogopslag hoeveel
        voertuigen online zijn en of er meldingen zijn. Er hoeft u nu nog
        niets te doen — alles werkt vanzelf.
      </>
    ),
  },
  {
    title: "De live kaart",
    body: (
      <>
        Klik in het menu op <strong>Kaart</strong>. Daar ziet u al uw
        voertuigen in realtime bewegen. Klik op een auto voor de laatste
        gegevens, of gebruik de zoekbalk om een plaats te vinden.
      </>
    ),
  },
  {
    title: "Voertuigen toevoegen",
    body: (
      <>
        Ga naar <strong>Voertuigen</strong> en klik op <strong>+ Voertuig</strong>.
        Vul de naam en het kenteken in. Heeft u een GPS-tracker (zoals de
        Teltonika FMC920), koppel die dan aan het voertuig — daarna komt de
        locatie automatisch binnen.
      </>
    ),
  },
  {
    title: "Taken en meldingen",
    body: (
      <>
        Onder <strong>Taken</strong> maakt u werkopdrachten aan, bijvoorbeeld
        voor uw monteurs. Onder <strong>Alerts</strong> ziet u wat er is
        gebeurd — en u kunt instellen dat u een bericht krijgt bij snelheid,
        stilstand of het verlaten van een zone.
      </>
    ),
  },
  {
    title: "Klaar om te starten",
    body: (
      <>
        Dat was het al. Verken gerust op uw eigen tempo — u kunt deze
        rondleiding altijd opnieuw openen via <strong>Instellingen</strong>.
        Veel plezier met het volgen van uw wagenpark!
      </>
    ),
  },
];

export interface TourProps {
  /** Sluiten (afgerond of overgeslagen) — de caller zet dan de localStorage-flag. */
  onClose: () => void;
}

export function Tour({ onClose }: TourProps) {
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  return (
    <Modal
      open
      onClose={onClose}
      title={`Rondleiding — ${index + 1} van ${STEPS.length}`}
    >
      <div className="space-y-5">
        <div>
          <div className="mb-3 flex gap-1.5" aria-hidden="true">
            {STEPS.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  i <= index ? "bg-blue-600" : "bg-slate-200"
                }`}
              />
            ))}
          </div>
          <h3 className="text-lg font-bold text-slate-900">{step.title}</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">{step.body}</p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-50"
          >
            Overslaan
          </button>
          <button
            type="button"
            onClick={() => (last ? onClose() : setIndex((i) => i + 1))}
            className="flex-1 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            {last ? "Aan de slag! 🚀" : "Volgende →"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default Tour;
