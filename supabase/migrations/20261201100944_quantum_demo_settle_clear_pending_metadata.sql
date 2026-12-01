-- Clear pending metadata atomically when Deriv confirms settlement.
-- Also repair rows already settled by earlier worker versions.
CREATE OR REPLACE FUNCTION public.quantum_demo_settle(p_user_id uuid, p_order_id uuid, p_contract_id text, p_tx_id text, p_status text, p_buy numeric, p_sell numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  o public.quantum_demo_bot_orders%rowtype;
  pnl numeric;
  r public.quantum_demo_bot_control%rowtype;
BEGIN
  IF p_status NOT IN ('won','lost','sold')
     OR p_contract_id IS NULL
     OR p_tx_id IS NULL
     OR p_buy IS NULL OR p_buy <= 0
     OR p_sell IS NULL OR p_sell < 0 THEN
    RETURN jsonb_build_object('settled',false,'code','INVALID_SETTLEMENT');
  END IF;

  SELECT * INTO o
  FROM public.quantum_demo_bot_orders
  WHERE id = p_order_id AND user_id = p_user_id
  FOR UPDATE;

  IF o.id IS NULL THEN
    RETURN jsonb_build_object('settled',false,'code','ORDER_NOT_SETTLEABLE');
  END IF;

  IF o.status IN ('won','lost','sold') THEN
    IF o.status = p_status
       AND o.contract_id = p_contract_id
       AND o.buy_transaction_id = p_tx_id
       AND round(o.buy_price,2) = round(p_buy,2)
       AND round(o.sell_price,2) = round(p_sell,2)
       AND round(o.profit,2) = round(p_sell - p_buy,2) THEN
      UPDATE public.quantum_demo_bot_orders
      SET pending_reason = NULL,
          reconciliation_status = 'settled_confirmed',
          updated_at = now()
      WHERE id = o.id
        AND (pending_reason IS NOT NULL OR reconciliation_status IS DISTINCT FROM 'settled_confirmed');

      SELECT coalesce(sum(profit),0) INTO pnl
      FROM public.quantum_demo_bot_orders
      WHERE user_id = p_user_id
        AND control_version = o.control_version
        AND status IN ('won','lost','sold');

      RETURN jsonb_build_object(
        'settled',true,
        'alreadySettled',true,
        'profit',o.profit,
        'sessionProfit',pnl
      );
    END IF;

    RETURN jsonb_build_object('settled',false,'code','ORDER_NOT_SETTLEABLE');
  END IF;

  IF o.status NOT IN ('buy_unknown','open')
     OR o.buy_requested_at IS NULL
     OR p_buy > o.stake
     OR (p_status = 'won' AND p_sell <= p_buy)
     OR (p_status = 'lost' AND p_sell >= p_buy) THEN
    RETURN jsonb_build_object('settled',false,'code','ORDER_NOT_SETTLEABLE');
  END IF;

  SELECT * INTO r
  FROM public.quantum_demo_bot_control
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF r.user_id IS NULL OR r.account_id <> o.account_id THEN
    RETURN jsonb_build_object('settled',false,'code','CONTROL_ACCOUNT_MISMATCH');
  END IF;

  UPDATE public.quantum_demo_bot_orders
  SET status = p_status,
      contract_id = p_contract_id,
      buy_transaction_id = p_tx_id,
      buy_price = p_buy,
      sell_price = p_sell,
      profit = round(p_sell - p_buy,2),
      settled_at = now(),
      pending_reason = NULL,
      reconciliation_status = 'settled_confirmed',
      updated_at = now()
  WHERE id = o.id;

  SELECT coalesce(sum(profit),0) INTO pnl
  FROM public.quantum_demo_bot_orders
  WHERE user_id = p_user_id
    AND control_version = o.control_version
    AND status IN ('won','lost','sold');

  IF pnl >= r.session_take_profit OR pnl <= -r.session_stop_loss THEN
    UPDATE public.quantum_demo_bot_control
    SET mode = 'stopped',
        observed_state = 'stopped',
        worker_id = NULL,
        lease_expires_at = NULL,
        stopped_at = now(),
        last_error = 'Session stop loss or take profit reached',
        control_version = control_version + 1,
        updated_at = now()
    WHERE user_id = p_user_id;
  END IF;

  RETURN jsonb_build_object('settled',true,'profit',round(p_sell - p_buy,2),'sessionProfit',pnl);
END;
$function$;

UPDATE public.quantum_demo_bot_orders
SET pending_reason = NULL,
    reconciliation_status = 'settled_confirmed',
    updated_at = now()
WHERE status IN ('won','lost','sold')
  AND settled_at IS NOT NULL
  AND (pending_reason IS NOT NULL OR reconciliation_status IS DISTINCT FROM 'settled_confirmed');
