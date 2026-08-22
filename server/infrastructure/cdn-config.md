# CDN Configuration for X-States ERP

## Recommended CDN: Cloudflare (Free Tier Sufficient)

### DNS Setup
1. Point `x-states.com` to Cloudflare nameservers
2. Enable proxy (orange cloud) for all A/CNAME records
3. SSL: Full (Strict) mode

### Page Rules
```
# Cache static assets aggressively
x-states.com/assets/*
  Cache Level: Cache Everything
  Edge Cache TTL: 1 month
  Browser Cache TTL: 1 year

# Cache images
x-states.com/images/*
  Cache Level: Cache Everything
  Edge Cache TTL: 1 week

# Don't cache API
x-states.com/api/*
  Cache Level: Bypass
  
# Don't cache auth
x-states.com/login*
  Cache Level: Bypass
```

### Cache Rules (Modern - replaces Page Rules)
```json
{
  "rules": [
    {
      "expression": "(http.request.uri.path matches \"^/assets/\")",
      "action": "set_cache_settings",
      "action_parameters": {
        "cache": true,
        "edge_ttl": { "default": 2592000 },
        "browser_ttl": { "default": 31536000 }
      }
    },
    {
      "expression": "(http.request.uri.path matches \"^/api/\")",
      "action": "set_cache_settings",
      "action_parameters": {
        "cache": false
      }
    }
  ]
}
```

### Performance Settings
- Auto Minify: HTML, CSS, JS ✅
- Brotli Compression: ✅
- HTTP/2: ✅
- HTTP/3 (QUIC): ✅
- Early Hints: ✅
- Rocket Loader: ❌ (can break React SPA)

### Security Settings
- WAF: ✅ (OWASP Core Ruleset)
- Bot Fight Mode: ✅
- Rate Limiting: 100 req/10s per IP on /api/*
- DDoS Protection: Automatic ✅

### Expected Impact
| Metric | Before CDN | After CDN |
|--------|-----------|-----------|
| TTFB (Iraq) | 800-1200ms | 100-200ms |
| Static asset load | 500ms | 20-50ms |
| API response | 200-400ms | 200-400ms (no change) |
| Bandwidth cost | 100% | 30-40% |
| DDoS protection | None | Automatic |

## Alternative: Bunny CDN (If Cloudflare blocked in region)
- Pull Zone: `x-states.b-cdn.net`
- Origin: Your server IP
- Cache: Standard + Smart Perma-Cache
- Cost: ~$1/TB (very cheap)

## Implementation Steps
1. Sign up for Cloudflare (free)
2. Add x-states.com domain
3. Update nameservers at registrar
4. Configure rules above
5. Enable "Always Online" for failover
6. Set up Workers for edge caching of API responses (optional)
