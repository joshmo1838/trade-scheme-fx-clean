-- Demo-only quote-edge calibration and strict unresolved-order ceiling.
ALTER TABLE public.quantum_demo_bot_orders
  ADD COLUMN IF NOT EXISTS strategy_version text,
  ADD COLUMN IF NOT EXISTS pending_reason text,
  ADD COLUMN IF NOT EXISTS reconciliation_status text;

ALTER TABLE public.quantum_demo_candidate_events
  ADD COLUMN IF NOT EXISTS strategy_version text,
  ADD COLUMN IF NOT EXISTS selector_sample_size integer,
  ADD COLUMN IF NOT EXISTS selector_win_rate numeric,
  ADD COLUMN IF NOT EXISTS selector_wilson_lower numeric,
  ADD COLUMN IF NOT EXISTS selector_wilson_upper numeric,
  ADD COLUMN IF NOT EXISTS selector_net_profit numeric,
  ADD COLUMN IF NOT EXISTS selector_max_drawdown numeric;

UPDATE public.quantum_demo_bot_orders
SET strategy_version = '1.0.0'
WHERE strategy_version IS NULL
  AND bot_id IN ('nexus-flow','volt-sprint','apex-signal','prism-range','straddle-shift','pulse-rhythm','vertex-digits','quantum-edge-ai','sterling-edge','meridian-pivot','regent-parity','atlas-range','windsor-continuity','marlow-flow','cadence-sequence','monarch-echo');

UPDATE public.quantum_demo_bot_orders
SET reconciliation_status = CASE
  WHEN status = 'open' THEN 'contract_open_confirmed'
  WHEN status = 'buy_unknown' THEN 'awaiting_deriv_contract_or_statement'
  WHEN status IN ('won','lost','sold') AND settled_at IS NOT NULL THEN 'settled_confirmed'
  WHEN status = 'quoted' THEN 'proposal_unpurchased'
  WHEN status IN ('expired','rejected','cancelled') THEN 'terminal_no_purchase'
  ELSE reconciliation_status END
WHERE reconciliation_status IS NULL;

-- A quote, reservation, uncertain Buy, or open contract occupies the sole Demo order slot.
-- The worker also checks the legacy order tables before quoting and immediately before purchase.
CREATE UNIQUE INDEX IF NOT EXISTS quantum_demo_one_unresolved_order_per_user
  ON public.quantum_demo_bot_orders (user_id)
  WHERE status IN ('quoted','reserved','buy_unknown','open');

CREATE INDEX IF NOT EXISTS quantum_demo_settled_calibration_lookup
  ON public.quantum_demo_bot_orders
    (user_id, account_id, market_symbol, contract_type, duration, duration_unit, contract_family, currency, bot_id, strategy_version, settled_at)
  WHERE status IN ('won','lost','sold') AND settled_at IS NOT NULL AND profit IS NOT NULL;
