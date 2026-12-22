// QA-reset: zet de door QA aangepaste staat terug naar de begintoestand.
//  - 2FA van admin uit (de app heeft geen uitzet-route; tests hebben
//    wachtwoord-login nodig)
//  - ruimt het secundaire QA-testaccount op
import { prisma } from "@/lib/db";

async function main() {
  const admin = await prisma.user.findFirst({ where: { email: "admin@gps.local" } });
  if (admin && (admin.totpEnabled || admin.totpSecret || admin.totpBackupCodes.length)) {
    await prisma.user.update({
      where: { id: admin.id },
      data: { totpEnabled: false, totpSecret: null, totpBackupCodes: [] },
    });
    console.log("2FA van admin gereset (uit)");
  } else {
    console.log("2FA stond al uit");
  }

  const removed = await prisma.user.deleteMany({ where: { email: "qa-tester@test.local" } });
  console.log(`QA-testaccount verwijderd: ${removed.count}`);
}

main().finally(() => prisma.$disconnect());
