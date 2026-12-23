import { toast } from 'sonner';

const REASONS = ['login_required', 'insufficient_permission'];

// A new tab keeps what was typed on this page. The login cookie is shared between tabs.
const openLogin = () => window.open('/?login=admin', '_blank', 'noopener');

async function showReason(response) {
  const body = await response.json().catch(() => null);
  if (!REASONS.includes(body?.reason)) return;
  toast.error(body.error, {
    id: 'refused-write',
    action: body.reason === 'login_required' ? { label: 'Log in', onClick: openLogin } : undefined,
  });
}

/**
 * Many pages say only "failed to save" when the API refuses a write. This shows the API's reason
 * for all of them. The page still gets the same response.
 */
export function reportRefusedWrites() {
  const send = window.fetch;
  window.fetch = async (...request) => {
    const response = await send(...request);
    if (response.status === 401 || response.status === 403) showReason(response.clone());
    return response;
  };
}
