// Netlify Edge Function: capture AI and search crawler requests via PostHog $http_log.
// Security model:
// - Skips all regular browser traffic immediately (zero human visitor tracking).
// - Only accepts public write-only PostHog project keys (`phc_*`), rejecting personal secret keys (`phx_*`).
// - Restricts outbound host to official PostHog Cloud HTTPS endpoints (defaults to US region).
// - Strips query strings and omits IPs, cookies, auth headers, and referrers (zero PII).
// - Runs asynchronously via context.waitUntil() with a 3s timeout and fail-open error handling.

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const ALLOWED_POSTHOG_HOSTS = new Set([
  'https://us.i.posthog.com',
  'https://eu.i.posthog.com',
]);

const MAX_UA_LENGTH = 512;
const INGEST_TIMEOUT_MS = 3000;

const BOT_RULES = [
  // 1. AI search indexing crawlers
  { name: 'OAI-SearchBot', vendor: 'OpenAI', category: 'ai_search', re: /OAI-SearchBot/i },
  { name: 'Claude-SearchBot', vendor: 'Anthropic', category: 'ai_search', re: /Claude-SearchBot/i },
  { name: 'PerplexityBot', vendor: 'Perplexity', category: 'ai_search', re: /PerplexityBot/i },
  { name: 'Google-CloudVertexBot', vendor: 'Google', category: 'ai_search', re: /Google-CloudVertexBot/i },
  { name: 'GrokBot', vendor: 'xAI', category: 'ai_search', re: /xAI-Bot|GrokBot|Grok-DeepSearch/i },
  { name: 'Kimi-SearchBot', vendor: 'Moonshot', category: 'ai_search', re: /Kimi-SearchBot/i },
  { name: 'DuckAssistBot', vendor: 'DuckDuckGo', category: 'ai_search', re: /DuckAssistBot/i },
  { name: 'YouBot', vendor: 'You.com', category: 'ai_search', re: /YouBot/i },
  { name: 'ExaBot', vendor: 'Exa', category: 'ai_search', re: /ExaBot|ExaSearchBot/i },

  // 2. AI real-time user-triggered fetchers and coding agents
  { name: 'ChatGPT-User', vendor: 'OpenAI', category: 'ai_user_fetch', re: /ChatGPT-User/i },
  { name: 'Claude-User', vendor: 'Anthropic', category: 'ai_user_fetch', re: /Claude-User/i },
  { name: 'Claude-Code', vendor: 'Anthropic', category: 'ai_user_fetch', re: /Claude-Code/i },
  { name: 'Perplexity-User', vendor: 'Perplexity', category: 'ai_user_fetch', re: /Perplexity-User/i },
  { name: 'Gemini-Deep-Research', vendor: 'Google', category: 'ai_user_fetch', re: /Gemini-Deep-Research/i },
  { name: 'GrokAgent', vendor: 'xAI', category: 'ai_user_fetch', re: /GrokAgent/i },
  { name: 'MistralAI-User', vendor: 'Mistral', category: 'ai_user_fetch', re: /MistralAI-User/i },
  { name: 'Meta-ExternalFetcher', vendor: 'Meta', category: 'ai_user_fetch', re: /Meta-ExternalFetcher/i },
  { name: 'FirecrawlAgent', vendor: 'Firecrawl', category: 'ai_user_fetch', re: /FirecrawlAgent/i },

  // 3. AI training and general AI crawlers
  { name: 'GPTBot', vendor: 'OpenAI', category: 'ai_training', re: /GPTBot/i },
  { name: 'ClaudeBot', vendor: 'Anthropic', category: 'ai_training', re: /ClaudeBot|Claude-Web/i },
  { name: 'Google-Extended', vendor: 'Google', category: 'ai_training', re: /Google-Extended/i },
  { name: 'GoogleOther', vendor: 'Google', category: 'ai_training', re: /GoogleOther/i },
  { name: 'Applebot-Extended', vendor: 'Apple', category: 'ai_training', re: /Applebot-Extended/i },
  { name: 'DeepSeekBot', vendor: 'DeepSeek', category: 'ai_training', re: /DeepSeekBot/i },
  { name: 'KimiBot', vendor: 'Moonshot', category: 'ai_training', re: /KimiBot/i },
  { name: 'MiniMaxBot', vendor: 'MiniMax', category: 'ai_training', re: /MiniMaxBot/i },
  { name: 'QwenBot', vendor: 'Alibaba', category: 'ai_training', re: /QwenBot|TongyiBot/i },
  { name: 'Bytespider', vendor: 'ByteDance', category: 'ai_training', re: /Bytespider|DoubaoBot/i },
  { name: 'Meta-ExternalAgent', vendor: 'Meta', category: 'ai_training', re: /Meta-ExternalAgent/i },
  { name: 'Amazonbot', vendor: 'Amazon', category: 'ai_training', re: /Amazonbot/i },
  { name: 'CohereBot', vendor: 'Cohere', category: 'ai_training', re: /cohere-ai|cohere-training-data-crawler/i },
  { name: 'CCBot', vendor: 'CommonCrawl', category: 'ai_training', re: /CCBot/i },

  // 4. Traditional search crawlers (baseline control group; also ground Gemini, Copilot, and Yuanbao)
  { name: 'Googlebot', vendor: 'Google', category: 'search_engine', re: /Googlebot/i },
  { name: 'Bingbot', vendor: 'Microsoft', category: 'search_engine', re: /bingbot/i },
  { name: 'Applebot', vendor: 'Apple', category: 'search_engine', re: /Applebot/i },
  { name: 'Baiduspider', vendor: 'Baidu', category: 'search_engine', re: /Baiduspider/i },
  { name: 'Sogou', vendor: 'Sogou', category: 'search_engine', re: /Sogou/i },
];

function getEnv(name) {
  return globalThis.Netlify?.env?.get(name);
}

function resolvePosthogHost() {
  const rawHost = (getEnv('POSTHOG_HOST') || DEFAULT_POSTHOG_HOST).trim().replace(/\/+$/, '');
  return ALLOWED_POSTHOG_HOSTS.has(rawHost) ? rawHost : DEFAULT_POSTHOG_HOST;
}

export default async function aiCrawlerMonitor(request, context) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;

  const ua = (request.headers.get('user-agent') || '').slice(0, MAX_UA_LENGTH);
  const bot = BOT_RULES.find((rule) => rule.re.test(ua));

  // Fast path: pass all normal human requests through untouched.
  if (!bot) return;

  // Only allow public write-only Project API Keys (`phc_*`), never personal secret keys (`phx_*`).
  const apiKey = getEnv('POSTHOG_KEY')?.trim();
  if (!apiKey || !apiKey.startsWith('phc_')) return;

  const response = await context.next();

  try {
    const posthogHost = resolvePosthogHost();
    const url = new URL(request.url);
    const cleanUrl = `${url.origin}${url.pathname}`;

    const payload = {
      api_key: apiKey,
      event: '$http_log',
      distinct_id: `http_log_${bot.name.toLowerCase()}`,
      timestamp: new Date().toISOString(),
      properties: {
        $process_person_profile: false,
        $raw_user_agent: ua,
        $current_url: cleanUrl,
        $host: url.hostname,
        $pathname: url.pathname,
        status_code: response.status,
        method: request.method,
        bot_name: bot.name,
        bot_vendor: bot.vendor,
        bot_category: bot.category,
      },
    };

    const ingestPromise = fetch(`${posthogHost}/i/v0/e/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    }).catch(() => {});

    if (typeof context.waitUntil === 'function') {
      context.waitUntil(ingestPromise);
    }
  } catch {
    // Monitoring failures must never affect site responses.
  }

  return response;
}

export const config = {
  path: '/*',
  // Exclude Next.js static assets, RSC payloads, OG images, and search API endpoints.
  // Keeps HTML docs pages, /llms.txt, /llms-full.txt, /llms.mdx/*, /sitemap.xml, and /robots.txt tracked.
  excludedPath: [
    '/_next/*',
    '/__next.*',
    '/images/*',
    '/og/*',
    '/api/*',
    '/*.css',
    '/*.js',
    '/*.mjs',
    '/*.map',
    '/*.png',
    '/*.jpg',
    '/*.jpeg',
    '/*.webp',
    '/*.gif',
    '/*.svg',
    '/*.ico',
    '/*.woff',
    '/*.woff2',
    '/*.ttf',
    '/*.mp4',
    '/*.webm',
    '/*.zip',
  ],
};
