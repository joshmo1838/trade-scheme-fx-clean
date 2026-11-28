import { createClient } from '@/lib/supabase/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import FreeBotDerivBuilder from '../FreeBotDerivBuilder';

export const dynamic = 'force-dynamic';

export default async function FreeBotBuilderPage() {
  let connectionStatus = 'Not connected';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (user && supabaseUrl && serviceKey) {
    try {
      const admin = createAdminClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data } = await admin.from('deriv_connections').select('status,expires_at')
        .eq('user_id', user.id).maybeSingle();
      if (data?.status === 'connected') {
        connectionStatus = data.expires_at && new Date(data.expires_at).getTime() <= Date.now()
          ? 'Expired' : 'Connected';
      }
    } catch {
      connectionStatus = 'Unable to verify connection';
    }
  }
  return <FreeBotDerivBuilder connectionStatus={connectionStatus} />;
}
