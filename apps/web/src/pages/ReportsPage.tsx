import { addDays, addMonths, parseISODate, toISODate } from '@ostatok/core';
import type { ReportResponse } from '@ostatok/shared';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api } from '../api/client';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { UnsortedBanner } from '../components/UnsortedBanner';
import { ddmm, formatRub, localToday } from '../lib/format';

type Range = 'month' | '3m' | '6m' | 'year' | 'custom';
const RANGES: { id: Range; label: string }[] = [
  { id: 'month', label: 'Месяц' },
  { id: '3m', label: '3 мес' },
  { id: '6m', label: 'Полгода' },
  { id: 'year', label: 'Год' },
  { id: 'custom', label: 'Своё' },
];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

/** Компактно для подписей осей: 45 000 → «45к». */
const short = (k: number) => {
  const r = Math.abs(k) / 100;
  const s =
    r >= 1_000_000
      ? `${(r / 1_000_000).toFixed(1).replace('.', ',')} млн`
      : r >= 1000
        ? `${Math.round(r / 1000)}к`
        : `${(r / 1000).toFixed(1).replace('.', ',')}к`;
  return (k < 0 ? '−' : '') + s;
};
const monthStart = (y: number, m: number) => toISODate(y, m, 1);
const monthEnd = (y: number, m: number) => {
  const n = addMonths(y, m, 1);
  return addDays(toISODate(n.year, n.month, 1), -1);
};

/** Отчёты за произвольный диапазон: итоги, графики и таблица категорий. */
export function ReportsPage() {
  const { budgetId } = useShell();
  const today = localToday();
  const { year: ty, month: tm } = parseISODate(today);
  const [range, setRange] = useState<Range>('month');
  const [anchor, setAnchor] = useState({ year: ty, month: tm });
  const [custom, setCustom] = useState({ from: monthStart(ty, tm), to: today });
  const [groupChoice, setGroup] = useState<'month' | 'period' | null>(null);

  let from: string;
  let to: string;
  if (range === 'month') {
    from = monthStart(anchor.year, anchor.month);
    to = monthEnd(anchor.year, anchor.month);
  } else if (range === 'custom') {
    ({ from, to } = custom);
  } else {
    const back = range === '3m' ? 2 : range === '6m' ? 5 : 11;
    const s = addMonths(ty, tm, -back);
    from = monthStart(s.year, s.month);
    to = monthEnd(ty, tm);
  }
  const spanDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  // Короткий диапазон — по периодам зарплаты, длинный — по месяцам
  const group = groupChoice ?? (spanDays <= 62 ? 'period' : 'month');
  const valid = from <= to;

  const report = useQuery({
    queryKey: ['budgets', budgetId, 'reports', from, to, group] as const,
    queryFn: () =>
      api<ReportResponse>(`/budgets/${budgetId}/reports?from=${from}&to=${to}&group=${group}`),
    enabled: valid,
  });
  const r = report.data;
  const label = (b: ReportResponse['buckets'][number]) =>
    group === 'month'
      ? `${MONTHS[Number(b.key.slice(5, 7)) - 1]}${b.key.slice(0, 4) !== String(ty) ? ` ${b.key.slice(2, 4)}` : ''}`
      : ddmm(b.start);

  return (
    <>
      <BackTitle>Отчёты</BackTitle>
      <UnsortedBanner where="report" />

      <div className="chips" style={{ margin: '12px var(--gx) 0' }}>
        {RANGES.map((x) => (
          <button
            key={x.id}
            className={`chip${range === x.id ? ' on' : ''}`}
            onClick={() => {
              setRange(x.id);
              setGroup(null);
            }}
          >
            {x.label}
          </button>
        ))}
      </div>

      {range === 'month' && (
        <div className="periodbar" style={{ paddingTop: 8 }}>
          <button
            className="sq"
            aria-label="Предыдущий месяц"
            onClick={() => setAnchor(addMonths(anchor.year, anchor.month, -1))}
          >
            ‹
          </button>
          <span className="dates">
            {MONTHS_FULL[anchor.month - 1]} {anchor.year !== ty ? anchor.year : ''}
          </span>
          <button
            className="sq"
            aria-label="Следующий месяц"
            disabled={anchor.year === ty && anchor.month === tm}
            onClick={() => setAnchor(addMonths(anchor.year, anchor.month, 1))}
          >
            ›
          </button>
        </div>
      )}
      {range === 'custom' && (
        <div className="row" style={{ margin: '10px var(--gx) 0' }}>
          <input
            className="input"
            type="date"
            aria-label="С"
            value={custom.from}
            max={custom.to}
            onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })}
          />
          —
          <input
            className="input"
            type="date"
            aria-label="По"
            value={custom.to}
            min={custom.from}
            onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })}
          />
        </div>
      )}
      {range !== 'month' && range !== 'custom' && (
        <div className="sub">
          {ddmm(from)}.{from.slice(2, 4)} – {ddmm(to)}.{to.slice(2, 4)}
        </div>
      )}

      <div className="seg" style={{ margin: '12px var(--gx) 0' }}>
        <button className={group === 'period' ? 'on' : ''} onClick={() => setGroup('period')}>
          По периодам ЗП
        </button>
        <button className={group === 'month' ? 'on' : ''} onClick={() => setGroup('month')}>
          По месяцам
        </button>
      </div>

      {!valid ? (
        <p className="error center">«С» позже «по»</p>
      ) : !r ? (
        <div className="empty">🦔 Считаю…</div>
      ) : (
        <>
          <section className="sec">
            <div className="tiles">
              <Tile label="Доход" value={formatRub(r.totals.income)} />
              <Tile label="Расход" value={formatRub(r.totals.expense)} />
              <Tile
                label="Итог"
                value={
                  (r.totals.income - r.totals.expense > 0 ? '+' : '') +
                  formatRub(r.totals.income - r.totals.expense)
                }
                tone={r.totals.income - r.totals.expense < 0 ? 'neg' : 'pos'}
              />
              <Tile label="Отложено" value={formatRub(r.totals.saved)} />
            </div>
          </section>

          <section className="sec">
            <div className="sec-h">
              <span>Доход и расход</span>
            </div>
            <div className="list" style={{ padding: '12px 14px' }}>
              <BarsChart buckets={r.buckets} label={label} />
            </div>
          </section>

          {r.buckets.some((b) => b.money !== null) && (
            <section className="sec">
              <div className="sec-h">
                <span>Деньги на счетах</span>
                <span>на конец {group === 'month' ? 'месяца' : 'периода'}</span>
              </div>
              <div className="list" style={{ padding: '12px 14px' }}>
                <LineChart buckets={r.buckets} label={label} />
              </div>
            </section>
          )}

          <CategoryTable r={r} label={label} />
        </>
      )}
    </>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'neg' | 'pos' }) {
  return (
    <div className="tile">
      <small>{label}</small>
      <b className={`num ${tone ?? ''}`}>{value}</b>
    </div>
  );
}

type Buckets = ReportResponse['buckets'];

/** Сгруппированные столбики: доход и расход по столбцам отчёта, подсказка по касанию. */
function BarsChart({
  buckets,
  label,
}: {
  buckets: Buckets;
  label: (b: Buckets[number]) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...buckets.flatMap((b) => [b.income, b.expense]));
  const h = 140;
  const colW = Math.max(36, Math.min(64, 320 / Math.max(buckets.length, 1)));
  const w = colW * buckets.length;
  const bw = Math.min(14, (colW - 10) / 2);
  const ticks = [0.5, 1].map((f) => f * max);
  const sel = hover === null ? null : buckets[hover]!;

  return (
    <div className="viz">
      <div className="legend">
        <span>
          <i style={{ background: 'var(--viz-inc)' }} /> доход
        </span>
        <span>
          <i style={{ background: 'var(--viz-exp)' }} /> расход
        </span>
      </div>
      <div className="viz-tip" aria-live="polite">
        {sel ? (
          <>
            <b>{label(sel)}</b> · доход {formatRub(sel.income)} · расход {formatRub(sel.expense)}
          </>
        ) : (
          'Коснись столбца, чтобы увидеть суммы'
        )}
      </div>
      <div className="viz-scroll">
        <svg
          width={w + 34}
          height={h + 22}
          role="img"
          aria-label="Доход и расход по столбцам отчёта"
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
        >
          {ticks.map((t) => {
            const y = h - (t / max) * (h - 8);
            return (
              <g key={t}>
                <line x1={34} x2={w + 34} y1={y} y2={y} className="grid" />
                <text x={30} y={y + 4} textAnchor="end" className="axis">
                  {short(t)}
                </text>
              </g>
            );
          })}
          <line x1={34} x2={w + 34} y1={h} y2={h} className="base" />
          {buckets.map((b, i) => {
            const x = 34 + i * colW + (colW - bw * 2 - 2) / 2;
            const hi = ((b.income / max) * (h - 8)) | 0;
            const he = ((b.expense / max) * (h - 8)) | 0;
            return (
              <g
                key={b.key}
                onPointerEnter={() => setHover(i)}
                onPointerDown={() => setHover(i)}
                style={{ cursor: 'pointer' }}
              >
                <rect x={34 + i * colW} y={0} width={colW} height={h + 22} fill="transparent" />
                {hover === i && (
                  <rect x={34 + i * colW + 2} y={0} width={colW - 4} height={h} className="hl" />
                )}
                <Bar x={x} y={h - hi} w={bw} h={hi} fill="var(--viz-inc)" />
                <Bar x={x + bw + 2} y={h - he} w={bw} h={he} fill="var(--viz-exp)" />
                <text x={34 + i * colW + colW / 2} y={h + 16} textAnchor="middle" className="axis">
                  {label(b)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/** Столбик со скруглённым верхом (4px), основание прямое. */
function Bar({ x, y, w, h, fill }: { x: number; y: number; w: number; h: number; fill: string }) {
  if (h <= 0) return null;
  const r = Math.min(4, w / 2, h);
  return (
    <path
      d={`M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`}
      fill={fill}
    />
  );
}

/** Линия «деньги на счетах» на конец каждого столбца. */
function LineChart({
  buckets,
  label,
}: {
  buckets: Buckets;
  label: (b: Buckets[number]) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = buckets.map((b, i) => ({ b, i })).filter((p) => p.b.money !== null);
  const values = pts.map((p) => p.b.money!);
  const lo = Math.min(0, ...values);
  const hi = Math.max(1, ...values);
  const h = 120;
  const colW = Math.max(36, Math.min(64, 320 / Math.max(buckets.length, 1)));
  const w = colW * buckets.length;
  const x = (i: number) => 34 + i * colW + colW / 2;
  const y = (v: number) => 6 + (1 - (v - lo) / (hi - lo || 1)) * (h - 12);
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.b.money!)}`).join(' ');
  const sel = hover === null ? null : buckets[hover];

  return (
    <div className="viz">
      <div className="viz-tip" aria-live="polite">
        {sel && sel.money !== null ? (
          <>
            <b>{label(sel)}</b> · {formatRub(sel.money)}
          </>
        ) : (
          'Коснись точки, чтобы увидеть сумму'
        )}
      </div>
      <div className="viz-scroll">
        <svg
          width={w + 34}
          height={h + 22}
          role="img"
          aria-label="Деньги на счетах на конец столбца"
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
        >
          {lo < 0 && <line x1={34} x2={w + 34} y1={y(0)} y2={y(0)} className="base" />}
          {[lo, hi].map((t) => (
            <text key={t} x={30} y={y(t) + 4} textAnchor="end" className="axis">
              {short(t)}
            </text>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={h} className="grid" />}
          <path d={d} fill="none" stroke="var(--viz-inc)" strokeWidth={2} strokeLinejoin="round" />
          {pts.map((p) => (
            <g
              key={p.b.key}
              onPointerEnter={() => setHover(p.i)}
              onPointerDown={() => setHover(p.i)}
              style={{ cursor: 'pointer' }}
            >
              <rect x={34 + p.i * colW} y={0} width={colW} height={h} fill="transparent" />
              <circle
                cx={x(p.i)}
                cy={y(p.b.money!)}
                r={hover === p.i ? 6 : 4}
                fill="var(--viz-inc)"
                stroke="var(--card)"
                strokeWidth={2}
              />
            </g>
          ))}
          {buckets.map((b, i) => (
            <text key={b.key} x={x(i)} y={h + 16} textAnchor="middle" className="axis">
              {label(b)}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}

/** Таблица: категории (и статьи по нажатию) × столбцы отчёта, итог, среднее, план. */
function CategoryTable({ r, label }: { r: ReportResponse; label: (b: Buckets[number]) => string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const n = r.buckets.length;
  const avg = (total: number) => Math.round(total / Math.max(n, 1));
  const cell = (v: number) => (v ? short(v) : '·');

  return (
    <>
      <section className="sec">
        <div className="sec-h">
          <span>Расходы по категориям</span>
          <b className="num">{formatRub(r.totals.expense)}</b>
        </div>
        <div className="list table-wrap">
          <table className="report">
            <thead>
              <tr>
                <th>Категория</th>
                {r.buckets.map((b) => (
                  <th key={b.key}>{label(b)}</th>
                ))}
                <th>Итого</th>
                <th>Доля</th>
                {n > 1 && <th>В среднем</th>}
                <th>План</th>
              </tr>
            </thead>
            <tbody>
              {r.categories.length === 0 && (
                <tr>
                  <td colSpan={n + 5} className="muted">
                    За этот срок трат нет
                  </td>
                </tr>
              )}
              {r.categories.map((c) => {
                const isOpen = open.has(c.id);
                const over = c.plan > 0 && c.total > c.plan;
                return (
                  <Fragment key={c.id}>
                    <tr
                      className={c.articles.length ? 'clickable' : ''}
                      onClick={() => {
                        if (!c.articles.length) return;
                        const next = new Set(open);
                        if (isOpen) next.delete(c.id);
                        else next.add(c.id);
                        setOpen(next);
                      }}
                    >
                      <th scope="row">
                        {c.icon} {c.name}
                        {c.articles.length > 0 && (
                          <span className="muted"> {isOpen ? '▴' : '▾'}</span>
                        )}
                      </th>
                      {c.byBucket.map((v, i) => (
                        <td key={i}>{cell(v)}</td>
                      ))}
                      <td>
                        <b>{short(c.total)}</b>
                      </td>
                      <td>
                        {r.totals.expense
                          ? `${Math.round((c.total / r.totals.expense) * 100)}%`
                          : '—'}
                      </td>
                      {n > 1 && <td>{short(avg(c.total))}</td>}
                      <td
                        className={over ? 'neg' : ''}
                        title={over ? 'факт выше плана' : undefined}
                      >
                        {c.plan ? short(c.plan) : '—'}
                        {over && ' ↑'}
                      </td>
                    </tr>
                    {isOpen &&
                      c.articles.map((a) => (
                        <tr key={a.id ?? 'none'} className="sub-row">
                          <th scope="row">{a.name}</th>
                          {a.byBucket.map((v, i) => (
                            <td key={i}>{cell(v)}</td>
                          ))}
                          <td>{short(a.total)}</td>
                          <td />
                          {n > 1 && <td>{short(avg(a.total))}</td>}
                          <td />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
          Суммы в тысячах. Нажми категорию — раскроются статьи. ↑ — факт выше плана за срок.
        </p>
      </section>

      {r.incomes.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>Доходы</span>
            <b className="num">{formatRub(r.totals.income)}</b>
          </div>
          <div className="list table-wrap">
            <table className="report">
              <thead>
                <tr>
                  <th>Тип</th>
                  {r.buckets.map((b) => (
                    <th key={b.key}>{label(b)}</th>
                  ))}
                  <th>Итого</th>
                  <th>План</th>
                </tr>
              </thead>
              <tbody>
                {r.incomes.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">{t.name}</th>
                    {t.byBucket.map((v, i) => (
                      <td key={i}>{cell(v)}</td>
                    ))}
                    <td>
                      <b>{short(t.total)}</b>
                    </td>
                    <td>{t.plan ? short(t.plan) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
