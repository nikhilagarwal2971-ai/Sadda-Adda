import { redirect } from "next/navigation";
import { AuthForm, AuthShell } from "@/components/AuthForm";
import { getSession } from "@/lib/auth";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getSession()) redirect("/");
  return <AuthShell><AuthForm mode="login" /></AuthShell>;
}
