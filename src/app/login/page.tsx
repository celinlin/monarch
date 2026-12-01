import { redirect } from "next/navigation";
import { userCount } from "@/lib/server/auth";
import { loginAction } from "../auth-actions";
import { AuthForm } from "../AuthForm";
import { AuthShell } from "../AuthShell";

export const dynamic = "force-dynamic";
export default function Login() {
  if (userCount() === 0) redirect("/setup");
  return (
    <AuthShell title="Bon retour" subtitle="Connectez-vous à votre espace de recherche.">
      <AuthForm action={loginAction} mode="login" />
    </AuthShell>
  );
}
