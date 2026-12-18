// Ponte de execução OPCIONAL via webhook — DESLIGADA por defeito.
// Só envia se TODAS estas variáveis existirem no Render (Environment,
// nunca no código/GitHub/chat):
//   EXECUTION_WEBHOOK_ENABLED=true
//   EXECUTION_WEBHOOK_URL=https://... (só HTTPS)
//   EXECUTION_WEBHOOK_SECRET=... (assina HMAC-SHA256, nunca é enviado)
// Isto NÃO é uma corretora ligada: só entrega o evento (abertura/fecho)
// ao endpoint que o dono configurar. Sem esse endpoint a executar do
// outro lado, nenhuma ordem real acontece. Falhas nunca derrubam o VIP.
import crypto from 'node:crypto';

export function createExecutionBridge({ env = process.env, fetchImpl = globalThis.fetch,
                                        logger = console } = {}) {
  const enabledFlag = String(env.EXECUTION_WEBHOOK_ENABLED || '').trim().toLowerCase() === 'true';
  const url = String(env.EXECUTION_WEBHOOK_URL || '').trim();
  const secret = String(env.EXECUTION_WEBHOOK_SECRET || '');
  const urlOk = /^https:\/\//i.test(url);
  const configured = Boolean(urlOk && secret);
  const enabled = Boolean(enabledFlag && configured);

  function status() {
    return { enabled, configured, enabledFlag,
      note: enabled
        ? 'webhook de execução ativo — entrega eventos ao endpoint configurado; execução real depende desse endpoint/corretora, não está garantida aqui'
        : 'ponte de execução desligada (defeito) — nenhuma ordem é enviada; ativar só com EXECUTION_WEBHOOK_ENABLED/URL/SECRET no Render' };
  }

  async function send(event) {
    if (!enabled) return { ok: false, skipped: 'disabled' };
    const payload = JSON.stringify({ source: 'black-diamond', version: '5.0',
      sentAt: new Date().toISOString(), ...event });
    const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    try {
      const r = await fetchImpl(url, { method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   'X-BlackDiamond-Signature': `sha256=${signature}` },
        body: payload, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`webhook HTTP ${r.status}`);
      return { ok: true, status: r.status };
    } catch (e) {
      (logger.error || logger.log)('[execucao-webhook]', `falhou (VIP continua): ${e.message}`);
      return { ok: false, error: e.message };
    }
  }
  return { enabled, configured, status, send };
}
