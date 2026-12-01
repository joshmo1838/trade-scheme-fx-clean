import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ProAIDemoWorkspace from "@/app/dashboard/v4/ProAIDemoWorkspace";

export const metadata = { title: "Bot Trader | Trade Scheme FX" };
export const dynamic = "force-dynamic";

export default async function BotTraderPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/bot-trader");
  return <main><ProAIDemoWorkspace trader /></main>;
}
