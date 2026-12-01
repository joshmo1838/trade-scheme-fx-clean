import TradeDeskWorkspace from "@/app/components/TradeDeskWorkspace";
export const metadata = {
  title: "Manual Digit Trader | Trade Scheme FX",
  description: "Adaptive one-tick Digit Over/Under execution using a linked Deriv Demo USD account, fresh quotes, market-flow checks, and settled-trade validation. Real-account execution is disabled.",
};
export default function Page() { return <TradeDeskWorkspace />; }
