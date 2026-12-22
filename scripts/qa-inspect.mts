// QA-introspectie: users, sessies, 2FA-status, API-keys (alleen lezen)
import { prisma } from "@/lib/db";

async function main() {
  const users = await prisma.user.findMany({
    select: {
      id: true, email: true, username: true, role: true, isActive: true,
      totpEnabled: true, totpBackupCodes: true, createdAt: true,
    },
  });
  console.log("USERS:");
  for (const u of users) {
    console.log(
      ` - ${u.email} (${u.username}) role=${u.role} active=${u.isActive} 2fa=${u.totpEnabled} backupCodes=${u.totpBackupCodes.length} created=${u.createdAt.toISOString()}`
    );
  }

  const sessions = await prisma.session.groupBy({ by: ["userId"], _count: true });
  console.log("SESSIES per user:", JSON.stringify(sessions));

  const vehicles = await prisma.ingestSource.count({ where: { deletedAt: null } });
  const vehiclesDeleted = await prisma.ingestSource.count({
    where: { deletedAt: { not: null } },
  });
  console.log(`VOERTUIGEN: ${vehicles} actief, ${vehiclesDeleted} in prullenbak`);

  const points = await prisma.ingestPoint.count();
  console.log(`PUNTEN: ${points}`);

  const keys = await prisma.apiKey.count();
  console.log(`API-KEYS: ${keys}`);

  const notifs = await prisma.notification.count();
  console.log(`MELDINGEN: ${notifs}`);
}

main().finally(() => prisma.$disconnect());
