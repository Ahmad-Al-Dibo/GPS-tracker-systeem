// QA-hulp: maakt het secundaire testaccount aan (rol user) — idempotent.
import { prisma } from "@/lib/db";
import bcrypt from "bcryptjs";

async function main() {
  const email = "qa-tester@test.local";
  const passwordHash = await bcrypt.hash("QaTest1234!", 10);
  const user = await prisma.user.upsert({
    where: { email },
    update: { isActive: true, role: "user" },
    create: { email, username: "qa-tester", passwordHash, role: "user" },
  });
  console.log(`QA-account: ${user.email} (${user.role}, id=${user.id})`);
}

main().finally(() => prisma.$disconnect());
