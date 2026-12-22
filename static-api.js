// Sunucusuz sürüm: backend/ambience.py, preferences.py ve database.py'nin tarayıcıdaki karşılığı.
// Python tarafı değişirse burası da değişmeli; pages/test_pages.py ikisini karşılaştırır.
(function (root) {
  const CROWD_HOURS = [9, 13, 18, 22];
  const BASE_LUX = { forest: 190, library: 310, tech: 420, campus: 500 };
  const SLOT_MS = 10 * 60 * 1000;
  const TURKEY_MS = 3 * 60 * 60 * 1000;
  const DEFAULT_ORIGIN = { lat: 37.7415, lng: 29.0990, label: 'PAÜ ana giriş' };

  // Python'un round() davranışı: tam yarımlar çift sayıya yuvarlanır
  function round(x, digits) {
    if (digits) {
      const isExactTie = Number.isInteger(x * 2 ** (digits + 1));
      return isExactTie ? round(x * 10 ** digits) / 10 ** digits : Number(x.toFixed(digits));
    }
    const floor = Math.floor(x);
    if (x - floor === 0.5) return floor % 2 === 0 ? floor : floor + 1;
    return Math.round(x);
  }

  function seededUniform(key) {
    let h = 2166136261;
    for (const ch of key) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return (a, b) => {
      h = (h + 0x6D2B79F5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return a + (b - a) * (((t ^ (t >>> 14)) >>> 0) / 4294967296);
    };
  }

  function crowdAt(hours, hour) {
    const xs = [...CROWD_HOURS, CROWD_HOURS[0] + 24];
    const ys = [...hours, hours[0]];
    if (hour < CROWD_HOURS[0]) hour += 24;
    const i = xs.findIndex((x, n) => hour >= x && hour <= xs[n + 1]);
    return ys[i] + (ys[i + 1] - ys[i]) * (hour - xs[i]) / (xs[i + 1] - xs[i]);
  }

  function simulate(cafe, nowMs, uniform) {
    const slot = new Date(Math.floor(nowMs / SLOT_MS) * SLOT_MS + TURKEY_MS);
    const measuredAt = slot.toISOString().slice(0, 19) + '+03:00';
    uniform = uniform || seededUniform(`${cafe.id}-${measuredAt}`);
    const hour = slot.getUTCHours() + slot.getUTCMinutes() / 60;
    const daylight = hour >= 7 && hour <= 19 ? Math.sin(Math.PI * (hour - 7) / 12) : 0;
    const crowd = Math.min(100, Math.max(0, crowdAt(cafe.hours, hour) + uniform(-5, 5)));
    const noise = 77 - 7 * cafe.quiet_score + (crowd - 40) * 0.15 + uniform(-1.5, 1.5);
    const lux = (BASE_LUX[cafe.theme] || 350) * (0.75 + 0.4 * daylight) * uniform(0.95, 1.05);
    return {
      measured_at: measuredAt,
      noise_db: round(noise, 1),
      light_lux: round(lux),
      crowd_pct: round(crowd),
      temperature_c: round(21.5 + daylight + crowd * 0.015 + uniform(-0.6, 0.6), 1),
      humidity_pct: round(42 + crowd * 0.08 + uniform(-3, 3)),
      source: 'simulation'
    };
  }

  const NEGATION = /^(?:\s+\w+)?\s+(?:olma(?:sin|yan|dan)|degil|istemiyorum|istemem|sevmiyorum|yok)\b/;
  const CONCEPTS = {
    quiet: ['Sessiz', /\b(?:sessiz|gurultusuz|sakin|huzurlu|dingin|kutuphane)\w*/g, null],
    lively: ['Hareketli', /\b(?:gurultulu|hareketli|canli|sesli)\w*/g, 'quiet'],
    calm: ['Kalabalık olmayan', /\b(?:sakin|tenha|bos|issiz)\w*/g, null],
    crowded: ['Kalabalık', /\bkalabalik\w*/g, 'calm'],
    dim: ['Loş ışıklı', /\b(?:los|karanlik)\w*/g, 'bright'],
    bright: ['Aydınlık', /\b(?:aydinlik|parlak|ferah|isikli)\w*/g, 'dim'],
    cool: ['Serin', /\bserin\w*/g, 'warm'],
    warm: ['Sıcak', /\b(?:sicak|ilik)\b(?!\s+(?:kahve|icecek|cikolata))/g, 'cool'],
    plug: ['Bol prizli', /\b(?:priz|sarj)\w*/g, null],
    wifi: ['Hızlı internet', /\b(?:wi-?fi|internet)\w*/g, null],
    group: ['Grup masası', /\b(?:grup|ekip|toplanti|arkadaslar)\w*/g, null],
    terrace: ['Açık alan', /\b(?:teras|bahce|acik hava|acik alan)\w*/g, null],
    cheap: ['Ekonomik', /\b(?:ucuz|ekonomik|butce\w*|uygun fiyat\w*|hesapli)\w*/g, null]
  };
  const REGIONS = {
    kinikli: ['Kınıklı', /\bkinikli/],
    camlik: ['Çamlık', /\bcamlik/],
    kampus: ['Kampüs içi', /\bkampus\w*/]
  };
  const KNOWN_PLACES = ['kinikli', 'camlik', 'kampus', 'pau', 'pamukkale', 'denizli'];
  const AMENITIES = ['plug', 'wifi', 'group', 'terrace'];

  function fold(text) {
    return text.toLowerCase().replaceAll('ı', 'i').normalize('NFKD').replace(/\p{M}/gu, '');
  }

  function parseRequest(text) {
    const folded = fold(text);
    let wants = [];
    const searchable = folded
      .replace(/\b(?:los|az)\s+isik\w*/g, 'los')
      .replace(/\baz\s+gurultulu\b|\bgurultu\s+(?:olma\w+|istemiyorum|yok)/g, 'sessiz');
    for (const [key, [, pattern, opposite]] of Object.entries(CONCEPTS)) {
      for (const match of searchable.matchAll(pattern)) {
        const negated = NEGATION.test(searchable.slice(match.index + match[0].length));
        const want = negated ? opposite : key;
        if (want && !wants.includes(want)) wants.push(want);
      }
    }
    for (const [a, b] of [['quiet', 'lively'], ['calm', 'crowded'], ['dim', 'bright'], ['cool', 'warm']]) {
      if (wants.includes(a) && wants.includes(b)) {
        const later = wants.indexOf(a) > wants.indexOf(b) ? a : b;
        wants = wants.filter(w => w !== later);
      }
    }

    const price = folded.match(/\b(\d{2,3})\s*(?:tl|lira|₺)/);
    const maxPrice = price ? Number(price[1]) : null;
    if (maxPrice) wants = wants.filter(w => w !== 'cheap');
    const region = Object.keys(REGIONS).find(key => REGIONS[key][1].test(folded)) || null;

    const notes = [];
    for (const [, place] of text.matchAll(/([A-ZÇĞİÖŞÜ][\p{L}\p{N}_]+)['’][dt][ae](?![\p{L}\p{N}_])/gu)) {
      if (!KNOWN_PLACES.some(known => fold(place).startsWith(known))) {
        notes.push(`${place} için kayıtlı mekân yok, Denizli'deki mekânlar gösteriliyor.`);
      }
    }
    if (!wants.length && !maxPrice) {
      wants = ['quiet', 'calm'];
      notes.push('Ortam tercihi anlaşılamadı, sessiz ve sakin yerler önerildi.');
    }
    const understood = wants.map(key => CONCEPTS[key][0]);
    if (maxPrice) understood.push(`En fazla ${maxPrice} TL`);
    if (region) understood.push(REGIONS[region][0]);
    return { wants, maxPrice, region, understood, notes };
  }

  const ramp = (value, good, bad) => Math.max(0, Math.min(1, (value - bad) / (good - bad)));

  const MATCH = {
    quiet: (f, c) => ramp(c.noise_db, 42, 60),
    lively: (f, c) => ramp(c.noise_db, 58, 44),
    calm: (f, c) => ramp(c.crowd_pct, 25, 80),
    crowded: (f, c) => ramp(c.crowd_pct, 70, 20),
    dim: (f, c) => ramp(c.light_lux, 200, 450),
    bright: (f, c) => ramp(c.light_lux, 450, 200),
    cool: (f, c) => ramp(c.temperature_c, 21, 25),
    warm: (f, c) => ramp(c.temperature_c, 24, 20),
    plug: f => ramp(f.plug_score, 5, 2),
    wifi: f => ramp(f.wifi_score, 5, 2),
    group: f => Number(f.has_group_tables),
    terrace: f => Number(f.has_terrace),
    cheap: f => ramp(f.coffee_price, 90, 165)
  };

  function distanceKm(lat1, lng1, lat2, lng2) {
    const rad = deg => deg * Math.PI / 180;
    const a = Math.sin((rad(lat2) - rad(lat1)) / 2) ** 2
      + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }

  function evaluate(cafe, request) {
    const c = cafe.conditions;
    const parts = request.wants.map(k => [CONCEPTS[k][0], MATCH[k](cafe, c), AMENITIES.includes(k) ? 0.6 : 1]);
    if (request.maxPrice) {
      const limit = request.maxPrice;
      parts.push([`En fazla ${limit} TL`, ramp(cafe.coffee_price, limit, limit + 40), 1]);
    }
    const total = parts.reduce((sum, [, m, w]) => sum + m * w, 0);
    const score = round(100 * total / parts.reduce((sum, [, , w]) => sum + w, 0));
    const [level, message] = score >= 70 ? ['green', 'Bu kafe şu an uygun']
      : score >= 45 ? ['yellow', 'Orta düzeyde uygun'] : ['red', 'Şu an uygun değil'];
    const warnings = [];
    if (c.noise_db >= 55 && !request.wants.includes('lively')) warnings.push('Gürültü seviyesi yüksek');
    if (c.crowd_pct >= 70 && !request.wants.includes('crowded')) warnings.push('Şu an kalabalık');
    return {
      score, level, message, warnings,
      criteria: parts.map(([label, m]) => ({ label, match_pct: round(m * 100) }))
    };
  }

  function recommend(text, cafes, lat, lng) {
    const request = parseRequest(text);
    const origin = lat != null && lng != null ? { lat, lng, label: 'konumun' } : DEFAULT_ORIGIN;
    const results = cafes
      .filter(cafe => !request.region || cafe.region === request.region)
      .map(cafe => ({
        cafe_id: cafe.id, name: cafe.name, ...evaluate(cafe, request),
        distance_km: round(distanceKm(origin.lat, origin.lng, cafe.lat, cafe.lng), 2),
        conditions: cafe.conditions
      }))
      .sort((a, b) => b.score - a.score || a.distance_km - b.distance_km);
    return { understood: request.understood, notes: request.notes, origin: origin.label, results };
  }

  // Yorumlar yalnızca bu tarayıcıda saklanır
  const STORE = 'kafenibul-yorumlar';
  function savedReviews() {
    try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { return []; }
  }

  function getCafes() {
    const saved = savedReviews();
    return root.KAFENIBUL_CAFES.map(cafe => {
      const reviews = [...saved.filter(r => r.cafe_id === cafe.id), ...cafe.reviews];
      const sum = reviews.reduce((total, r) => total + r.rating, 0);
      return {
        ...cafe, reviews, reviews_count: reviews.length,
        average_rating: reviews.length ? round(sum / reviews.length, 1) : null,
        conditions: simulate(cafe, Date.now())
      };
    });
  }

  async function staticApi(path, body) {
    if (path === '/api/cafes') return getCafes();
    if (path === '/api/recommend') {
      if (body.text.length < 2 || body.text.length > 300) throw new Error('Geçersiz istek');
      return recommend(body.text, getCafes(), body.lat, body.lng);
    }
    const match = path.match(/^\/api\/cafes\/(\d+)\/reviews$/);
    if (!match) throw new Error(`Bilinmeyen adres: ${path}`);
    const { author_name, rating, comment } = body;
    if (author_name.length < 2 || author_name.length > 50 || comment.length < 3 || comment.length > 500) {
      throw new Error('Geçersiz yorum');
    }
    const review = {
      id: Date.now(), cafe_id: Number(match[1]), author_name, rating, comment,
      created_at: new Date().toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    };
    localStorage.setItem(STORE, JSON.stringify([review, ...savedReviews()]));
    return review;
  }

  root.staticApi = staticApi;
  if (typeof module !== 'undefined') module.exports = { simulate, recommend };
})(typeof window !== 'undefined' ? window : globalThis);
