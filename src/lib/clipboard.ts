// Gedeelde clipboard-helper. De moderne Clipboard API geeft een
// NotAllowedError als er geen user-gesture/permission is — dat wordt een
// console-fout als de belofte niet afgevangen wordt. Deze helper vangt alles
// af en valt terug op de legacy-methode, en gooit nooit een onbeheerde fout.

/** Kopieert tekst naar het klembord. Retourneert of het gelukt is. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied / non-secure context → fallback hieronder
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
