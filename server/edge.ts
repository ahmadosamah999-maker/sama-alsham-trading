/**
 * Supabase Edge Function entry for the always-on Telegram sender.
 * Called once a minute by pg_cron. Holds no exchange keys and never places orders.
 *
 * Bot token: the TELEGRAM_BOT_TOKEN secret if set, otherwise the bot_token column of the
 * locked state row. Never in code or in the repository.
 * State and chat id live in public.sama_trading_bot_state (RLS on, no policies: service role only).
 * The caller must present the row's cron_secret, so nobody else can trigger runs.
 */
import { parseState, runOnce } from "../src/server/runner";

declare const Deno: {
	env: { get(name: string): string | undefined };
	serve(handler: (req: Request) => Promise<Response>): void;
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
	const url = Deno.env.get("SUPABASE_URL");
	const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	if (!url || !key) return json({ error: "server not configured" }, 500);
	const table = `${url}/rest/v1/sama_trading_bot_state`;
	const headers = {
		apikey: key,
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
	};

	const rows = (await (
		await fetch(`${table}?id=eq.1&select=state,chat_id,cron_secret,bot_token`, { headers })
	).json()) as Array<{
		state: unknown;
		chat_id: string;
		cron_secret: string;
		bot_token: string | null;
	}>;
	const row = rows[0];
	if (!row) return json({ error: "state row missing" }, 500);
	if (req.headers.get("x-cron-secret") !== row.cron_secret)
		return json({ error: "unauthorized" }, 401);

	const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row.bot_token;
	if (!token) return json({ error: "bot token not set" }, 503);

	const send = async (text: string): Promise<boolean> => {
		try {
			const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					chat_id: row.chat_id,
					text,
					parse_mode: "HTML",
					disable_web_page_preview: true,
				}),
			});
			const body = (await res.json()) as { ok?: boolean };
			return body.ok === true;
		} catch {
			return false;
		}
	};

	const result = await runOnce(parseState(row.state), {
		fetchFn: (u, init) => fetch(u, init),
		now: () => Date.now(),
		send,
	});
	await fetch(`${table}?id=eq.1`, {
		method: "PATCH",
		headers: { ...headers, prefer: "return=minimal" },
		body: JSON.stringify({
			state: result.state,
			last_log: result.log,
			updated_at: new Date().toISOString(),
		}),
	});
	return json({ ok: true, log: result.log });
});
