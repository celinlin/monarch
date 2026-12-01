import { redirect } from "next/navigation";
import { userCount } from "@/lib/server/auth";
import { setupAction } from "../auth-actions";
import { AuthForm } from "../AuthForm";
import { AuthShell } from "../AuthShell";

export const dynamic = "force-dynamic";
export default function Setup() {
  if (userCount() > 0) redirect("/login");
  return (
    <AuthShell title="Bienvenue" subtitle="Créez votre compte. Vos données restent sur votre instance.">
      <AuthForm action={setupAction} mode="setup" />
    </AuthShell>
  );
}
