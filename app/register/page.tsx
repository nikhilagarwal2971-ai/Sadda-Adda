import { redirect } from "next/navigation";
import { AuthForm, AuthShell } from "@/components/AuthForm";
import { getSession } from "@/lib/auth";

export const metadata = { title: "Create account" };
export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  if (await getSession()) redirect("/");
  return <AuthShell><AuthForm mode="register" /></AuthShell>;
}
