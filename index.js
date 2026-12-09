<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ጉዞ ፖፕለስ (Guzo Poplus)</title>
  <link rel="manifest" href="https://guzo-plus-05wo.onrender.com/manifest.json" />
  <meta name="theme-color" content="#15803d" />
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #e2e8f0; color: #0f172a; }
    .wrap { max-width: 560px; margin: 0 auto; padding: 12px 14px 28px; }
    h1 { margin: 6px 0 4px; font-size: 1.55rem; color: #0f172a; font-weight: 700; }
    .subtitle { margin: 0 0 12px; font-size: 0.85rem; color: #475569; }
    .card {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 14px;
      margin-bottom: 12px;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
    }
    .call-label { font-size: 0.9rem; color: #334155; margin-bottom: 8px; font-weight: 600; }
    .call-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .call-btn, .sms-btn {
      display: block;
      width: 100%;
      text-align: center;
      color: #ffffff;
      text-decoration: none;
      padding: 11px 10px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 0.95rem;
    }
    .call-btn { background: #15803d; }
    .call-btn:hover { background: #166534; }
    .sms-btn { background: #0369a1; }
    .sms-btn:hover { background: #075985; }
    .nav-links { display: flex; flex-wrap: wrap; gap: 12px; margin: 10px 0 14px; font-size: 0.9rem; }
    .nav-links a { color: #1d4ed8; text-decoration: underline; font-weight: 600; }
    .section-title { margin: 0 0 6px; font-size: 1.15rem; font-weight: 700; color: #0f172a; }
    .tariff { font-size: 0.83rem; color: #475569; margin-bottom: 12px; line-height: 1.4; }
    .fare-preview {
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      color: #166534;
      padding: 9px 12px;
      border-radius: 7px;
      font-weight: 700;
      font-size: 0.92rem;
      margin-top: 10px;
    }
    label { display: block; font-size: 0.88rem; font-weight: 600; color: #1e293b; margin-top: 10px; margin-bottom: 4px; }
    input, select {
      width: 100%;
      padding: 10px 12px;
      border-radius: 7px;
      border: 1px solid #94a3b8;
      background: #ffffff;
      color: #0f172a;
      font-size: 0.95rem;
    }
    .submit-btn {
      margin-top: 14px;
      width: 100%;
      padding: 12px;
      border: none;
      border-radius: 8px;
      background: #15803d;
      color: #ffffff;
      font-weight: 700;
      font-size: 1rem;
      cursor: pointer;
    }
    .submit-btn:hover { background: #166534; }
    .submit-btn:disabled { opacity: 0.65; cursor: not-allowed; }
    #msg { margin-top: 10px; font-size: 0.9rem; font-weight: 600; min-height: 20px; }
    .ride-item { border-top: 1px solid #e2e8f0; padding: 9px 0; font-size: 0.88rem; color: #1e293b; }
    .ride-item:first-child { border-top: none; }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 0.7
