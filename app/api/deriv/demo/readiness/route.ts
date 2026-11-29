import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Informational readiness only. Actual access verifies the signed-in user's
// Trade Scheme Deriv connection and selected Demo account directly with Deriv.
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return NextResponse.json(
      { ready: false, reason: "AUTH_REQUIRED", mode: "demo" },
      { status: 401, headers },
    );
  }

  const executionEnabled = process.env.DERIV_DEMO_TRADING_ENABLED === "true";
  const brokerBuyEnabled = process.env.DERIV_DEMO_BROKER_BUY_ENABLED === "true";
  const reason = !executionEnabled ? "DEMO_EXECUTION_DISABLED"
    : !brokerBuyEnabled ? "DEMO_BROKER_BUY_SAFETY_HOLD"
    : "LINKED_DEMO_ACCOUNT_VERIFICATION_REQUIRED";

  return NextResponse.json({
    ready: false,
    executionEnabled,
    brokerBuyEnabled: executionEnabled && brokerBuyEnabled,
    reason,
    mode: "demo",
  }, { headers });
}
