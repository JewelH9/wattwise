import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { supabase } from '../lib/supabase';
import { useDevices } from '../devices/DeviceContext';
import { marginalRate, rupees } from '../lib/format';

const SIGNAL = '#0A6FA8';
const REGISTER = '#C62F1F';
const GRID = '#C9D1D6';
const TEXT = '#52616F';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const V_LOW = 216.2;     // 230 V minus 6%
const V_HIGH = 243.8;    // 230 V plus 6%

// ---------- small helpers ----------
const num = (x, d = 0) =>
  x == null || Number.isNaN(Number(x))
    ? '–'
    : Number(x).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });

const stamp = (ts) =>
  ts ? new Date(ts).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';

const shortDate = (d) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;

function duration(mins) {
  const m = Math.round(mins);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h} h ${r} min` : `${h} h`) : `${r} min`;
}

function Pill({ level, children }) {
  return <span className={`pill pill-${level}`}>{children}</span>;
}

// ---------- calculations ----------
function energyShares(profile) {
  const v = (profile ?? []).map((x) => x ?? 0);
  const total = v.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const part = (hours) => hours.reduce((a, h) => a + v[h], 0) / total;
  return { night: part([22, 23, 0, 1, 2, 3, 4, 5]), evening: part([18, 19, 20, 21]) };
}

function slabInfo(slabs, units) {
  const list = (slabs ?? []).map((s) => ({ cap: s.upto_units == null ? null : Number(s.upto_units), rate: Number(s.rate) }));
  if (!list.length) return null;
  const found = list.findIndex((s) => s.cap == null || units < s.cap);
  const cur = found === -1 ? list.length - 1 : found;
  return {
    list,
    rate: list[cur].rate,
    nextRate: list[cur + 1]?.rate ?? null,
    toNext: list[cur].cap != null ? list[cur].cap - units : null,
    nextCap: list[cur].cap,
  };
}

function describeEvent(e) {
  if (e.pulses >= 3 && e.avg_w >= 600) return 'Heavy load switching on and off (typical of an air conditioner or other compressor)';
  if (e.avg_w >= 1500) return 'Heavy steady load (typical of a water heater, induction cooktop or kettle)';
  if (e.avg_w >= 600) return 'Large steady load (for example an iron, microwave or washing machine)';
  return 'Medium load';
}

// ---------- pieces ----------
function SlabLadder({ info, units }) {
  const caps = info.list.filter((s) => s.cap != null).map((s) => s.cap);
  const top = (caps[caps.length - 1] ?? 100) * 1.25;
  let prev = 0;
  const segs = info.list.map((s) => {
    const to = s.cap == null ? top : s.cap;
    const seg = { from: prev, to, rate: s.rate };
    prev = to;
    return seg;
  });
  const pct = Math.min(100, (units / top) * 100);
  return (
    <div className="ladder" role="img"
         aria-label={`You have used ${num(units, 0)} units this cycle. The current rate is ${rupees(info.rate)} per unit.`}>
      <div className="ladder-bar">
        {segs.map((s, i) => (
          <div key={i} className="ladder-seg" style={{ width: `${((s.to - s.from) / top) * 100}%` }}>
            ₹{num(s.rate, s.rate % 1 ? 2 : 0)}
          </div>
        ))}
        <div className="ladder-marker" style={{ left: `${pct}%` }} />
      </div>
      <div className="ladder-ticks" aria-hidden="true">
        {caps.map((c) => (
          <span key={c} style={{ left: `${(c / top) * 100}%` }}>{num(c)}</span>
        ))}
      </div>
    </div>
  );
}

function ChartBars({ data, unit, highlight, label }) {
  return (
    <div className="chart chart-sm" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" stroke={TEXT} fontSize={12} tickLine={false} interval="preserveStartEnd" minTickGap={14} />
          <YAxis stroke={TEXT} fontSize={12} tickLine={false} unit={unit} />
          <Tooltip formatter={(v) => [`${num(v, unit.trim() === 'kWh' ? 1 : 0)}${unit}`, 'Average']} />
          <Bar dataKey="value" radius={[2, 2, 0, 0]}>
            {data.map((p, i) => <Cell key={i} fill={i === highlight ? REGISTER : SIGNAL} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function PowerQuality({ q }) {
  const n = q?.samples ?? 0;
  if (!n) return <p className="soft">No readings in the last 7 days yet.</p>;

  const lowPct = (q.v_low_n / n) * 100;
  const highPct = (q.v_high_n / n) * 100;
  const outPct = lowPct + highPct;
  const vLevel = outPct < 1 ? 'good' : outPct < 5 ? 'watch' : 'poor';

  const hasF = q.f_n > 0;
  const inBand = hasF ? (q.f_in_band_n / q.f_n) * 100 : null;
  const fLevel = inBand == null ? null : inBand >= 90 ? 'good' : inBand >= 70 ? 'watch' : 'poor';

  const hasPf = q.pf_sum_s > 0;
  const pf = hasPf ? Math.min(1, q.pf_sum_p / q.pf_sum_s) : null;
  const lowPfShare = q.pf_load_n > 0 ? (q.pf_low_n / q.pf_load_n) * 100 : null;
  const pfLevel = pf == null ? null : pf >= 0.9 ? 'good' : pf >= 0.8 ? 'watch' : 'poor';
  const label = { good: 'Good', watch: 'Watch', poor: 'Poor' };

  return (
    <div className="quality">
      <article>
        <h3>Voltage {vLevel && <Pill level={vLevel}>{label[vLevel]}</Pill>}</h3>
        <p className="q-big">{num(q.v_avg, 1)} V <span className="soft">average</span></p>
        <p className="soft">
          Range {num(q.v_min, 1)} to {num(q.v_max, 1)} V. Outside 216 to 244 V for {num(outPct, 1)}% of readings
          ({num(lowPct, 1)}% low, {num(highPct, 1)}% high).
        </p>
        <p className="soft">Lowest: {num(q.v_min, 1)} V on {stamp(q.v_min_at)}. Highest: {num(q.v_max, 1)} V on {stamp(q.v_max_at)}.</p>
        <p className="why">
          Indian rules generally allow low-voltage supply to vary by 6% either side of the declared 230 V, which is
          about 216 to 244 V. Each state sets its own exact standard, so check your state’s supply code before you
          complain. If readings leave this range often, keep this log and show it to your electricity provider.
          In practice, many networks drift by more than 6%.
        </p>
      </article>

      <article>
        <h3>Frequency {fLevel && <Pill level={fLevel}>{label[fLevel]}</Pill>}</h3>
        {hasF ? (
          <>
            <p className="q-big">{num(q.f_avg, 2)} Hz <span className="soft">average</span></p>
            <p className="soft">
              Range {num(q.f_min, 1)} to {num(q.f_max, 1)} Hz. Inside the allowed band for about {num(inBand, 0)}% of readings.
            </p>
          </>
        ) : (
          <p className="soft">No frequency readings yet. They appear once the device runs the updated firmware.</p>
        )}
        <p className="why">
          India’s grid aims for 50.000 Hz, with an allowed band of 49.900 to 50.050 Hz. Your meter reads in steps of
          0.1 Hz, so the share inside the band is approximate. You can’t change grid frequency, but it is a handy
          independent check that your meter is reading sensibly.
        </p>
      </article>

      <article>
        <h3>Power factor {pfLevel && <Pill level={pfLevel}>{label[pfLevel]}</Pill>}</h3>
        {hasPf ? (
          <>
            <p className="q-big">{num(pf, 2)} <span className="soft">weighted average</span></p>
            <p className="soft">
              {lowPfShare != null ? `Below 0.90 for ${num(lowPfShare, 0)}% of the time your load was above 50 W.` : ''}
            </p>
          </>
        ) : (
          <p className="soft">Not enough load yet to measure power factor.</p>
        )}
        <p className="why">
          Power factor is real power divided by apparent power (watts ÷ volt-amps). Below 1, your wiring carries more
          current than the useful work needs. Power-factor penalties and kVAh billing in India are aimed at industrial
          and other high-tension consumers; household bills are normally charged on kWh, so this does not change your
          bill. It mostly tells you about your appliances: chargers, LED drivers and fans often run below 1.
        </p>
      </article>
    </div>
  );
}

// ---------- the page, given loaded data ----------
export function AnalysisView({ d, summary, tariff, alwaysOn }) {
  if (!d || d.minutes < 60) {
    return <p className="lead">Not enough data yet. This page fills in after about an hour of readings.</p>;
  }

  const coverage = Math.min(1, d.minutes / (d.days * 1440));
  const avgDaily = d.minutes >= 360 ? (d.kwh * 1440) / d.minutes : null;
  const prevDaily = d.prev_minutes >= 360 ? (d.prev_kwh * 1440) / d.prev_minutes : null;
  const change = avgDaily != null && prevDaily ? ((avgDaily - prevDaily) / prevDaily) * 100 : null;
  const loadFactor = d.demand_w > 0 ? Math.min(1, d.avg_w / d.demand_w) : null;

  const profile = d.hour_profile ?? [];
  const hourData = profile.map((v, h) => ({ label: String(h).padStart(2, '0'), value: v }));
  const peakHour = profile.reduce((best, v, h) => (v != null && (best === -1 || v > profile[best]) ? h : best), -1);
  const shares = energyShares(profile);
  const dowData = (d.dow_profile ?? []).map((v, i) => ({ label: WEEKDAYS[i], value: v }));
  const dowPeak = dowData.reduce((best, p, i) => (p.value != null && (best === -1 || p.value > dowData[best].value) ? i : best), -1);

  const cycleKwh = summary?.cycle_kwh ?? 0;
  const info = tariff ? slabInfo(tariff.slabs, cycleKwh) : null;
  const rate = tariff ? marginalRate(cycleKwh, tariff.slabs) : null;

  let crossing = null;
  let projected = null;
  if (info && avgDaily > 0 && summary?.cycle_start) {
    const cycleEnd = new Date(summary.cycle_start);
    cycleEnd.setMonth(cycleEnd.getMonth() + 1);
    const daysLeft = Math.max(0, (cycleEnd - Date.now()) / 86_400_000);
    projected = cycleKwh + avgDaily * daysLeft;
    if (info.toNext != null) {
      const when = new Date(Date.now() + (info.toNext / avgDaily) * 86_400_000);
      if (when < cycleEnd) crossing = when;
    }
  }

  const standbyDaily = alwaysOn != null ? (alwaysOn * 24) / 1000 : null;
  const standbyMonthly = standbyDaily != null ? standbyDaily * 30 : null;
  const standbyCost = standbyMonthly != null && rate != null ? standbyMonthly * rate : null;
  const standbyShare = standbyDaily != null && avgDaily > 0 ? Math.min(1, standbyDaily / avgDaily) : null;

  const q = d.quality;
  const qOut = q?.samples ? ((q.v_low_n + q.v_high_n) / q.samples) * 100 : 0;
  const co2 = tariff ? d.kwh * Number(tariff.co2_kg_per_kwh) : null;

  const events = d.events ?? [];
  const biggest = events[0];

  const highlights = [];
  if (change != null && Math.abs(change) >= 10) {
    highlights.push(`Your daily use is ${change > 0 ? 'up' : 'down'} ${num(Math.abs(change), 0)}% compared with the previous ${d.days} days.`);
  }
  if (peakHour >= 0) {
    highlights.push(
      `Your busiest hour is ${hourLabel(peakHour)} to ${hourLabel((peakHour + 1) % 24)}, averaging ${num(profile[peakHour])} W.` +
      (shares ? ` Nights (22:00 to 06:00) account for ${num(shares.night * 100)}% of your energy.` : ''));
  }
  if (standbyCost != null && standbyShare != null) {
    highlights.push(`Things that never switch off use about ${num(alwaysOn)} W: roughly ${rupees(standbyCost)} a month, ${num(standbyShare * 100)}% of your energy.`);
  }
  if (crossing) {
    highlights.push(`At this pace you will pass ${num(info.nextCap)} units around ${shortDate(crossing)}, when each unit rises from ${rupees(info.rate)} to ${rupees(info.nextRate)}.`);
  }
  if (biggest) {
    highlights.push(`Your biggest event: ${stamp(biggest.start)}, lasting ${duration((new Date(biggest.end) - new Date(biggest.start)) / 60000)}, using ${num(biggest.wh / 1000, 1)} kWh above your base level.`);
  }
  if (qOut >= 1) {
    highlights.push(`Voltage was outside 216 to 244 V for ${num(qOut, 1)}% of readings in the last 7 days.`);
  }

  return (
    <>
      {highlights.length > 0 && (
        <section className="an-section highlights">
          <h2>What stands out</h2>
          <ul>{highlights.slice(0, 5).map((h, i) => <li key={i}>{h}</li>)}</ul>
        </section>
      )}

      <section className="an-section">
        <h2>Overview</h2>
        <dl className="facts">
          <div>
            <dt>Energy used</dt>
            <dd>{num(d.kwh, 1)} kWh
              {change != null && <span className="sub">{change >= 0 ? '▲' : '▼'} {num(Math.abs(change), 0)}% vs previous {d.days} days</span>}
            </dd>
          </div>
          <div><dt>Daily average</dt><dd>{avgDaily != null ? `${num(avgDaily, 1)} kWh` : '–'}</dd></div>
          <div>
            <dt>Peak demand (15 min)</dt>
            <dd>{num(d.demand_w)} W<span className="sub">{stamp(d.demand_at)}</span></dd>
          </div>
          <div>
            <dt>Load factor</dt>
            <dd>{loadFactor != null ? `${num(loadFactor * 100)}%` : '–'}
              <span className="sub">average ÷ peak. Near 100% is steady; low means short sharp peaks.</span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="an-section">
        <h2>When you use power</h2>
        <p className="soft">Average power for each hour of the day, over the last {d.days} days. The busiest hour is in red.</p>
        <ChartBars data={hourData} unit=" W" highlight={peakHour} label={`Average power by hour of day. Busiest hour ${peakHour >= 0 ? hourLabel(peakHour) : 'unknown'}.`} />
        {shares && (
          <p className="soft">
            Night (22:00 to 06:00): {num(shares.night * 100)}% of your energy. Evening (18:00 to 22:00): {num(shares.evening * 100)}%.
          </p>
        )}
        <h3>Day of the week</h3>
        <ChartBars data={dowData} unit=" kWh" highlight={dowPeak} label="Typical energy per day for each day of the week" />
      </section>

      {alwaysOn != null && (
        <section className="an-section">
          <h2>Always-on load</h2>
          <div className="insight">
            <span className="insight-num">{num(alwaysOn)} W</span>
            <div>
              <p className="soft">
                The lowest level your home drops to: fridge, router, standby lights and chargers. That is about {num(standbyMonthly)} kWh a month
                {standbyCost != null ? `, roughly ${rupees(standbyCost)}` : ''}
                {standbyShare != null ? `, and ${num(standbyShare * 100)}% of everything you use` : ''}.
              </p>
              {standbyCost != null && (
                <p className="soft">Cutting it in half would save about {rupees(standbyCost / 2)} a month.</p>
              )}
            </div>
          </div>
        </section>
      )}

      {info && (
        <section className="an-section">
          <h2>Where you are on your tariff</h2>
          <SlabLadder info={info} units={cycleKwh} />
          <p>
            You have used <strong>{num(cycleKwh, 1)} units</strong> this billing cycle. Your next unit costs{' '}
            <strong>{rupees(info.rate)}</strong>.
            {info.toNext != null && info.nextRate != null && (
              <> You have <strong>{num(Math.max(0, info.toNext), 1)} units</strong> left before the rate rises to {rupees(info.nextRate)}.</>
            )}
          </p>
          {crossing && <p className="soft">At about {num(avgDaily, 1)} units a day you would cross that line around {shortDate(crossing)}.</p>}
          {!crossing && info.toNext != null && projected != null && (
            <p className="soft">At this pace you will use about {num(projected)} units by the end of the cycle and stay below it.</p>
          )}
          <p className="soft">Slab rates are the ones in your Settings. Check them against your latest bill.</p>
        </section>
      )}

      <section className="an-section">
        <h2>Biggest power events</h2>
        {events.length === 0 ? (
          <p className="soft">No large events in this period. Events are loads of 300 W or more switching on above your base level.</p>
        ) : (
          <div className="table-wrap">
            <table className="events">
              <thead>
                <tr>
                  <th scope="col">Started</th><th scope="col">What it looks like</th>
                  <th scope="col">Lasted</th><th scope="col">Extra energy</th><th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => {
                  const mins = (new Date(e.end) - new Date(e.start)) / 60000;
                  return (
                    <tr key={e.start}>
                      <td>{stamp(e.start)}</td>
                      <td>
                        {describeEvent(e)}
                        <span className="sub">
                          {e.pulses >= 3 ? `about ${num(e.avg_w)} W while on, ${e.pulses} cycles` : `about ${num(e.avg_w)} W`}
                        </span>
                      </td>
                      <td>{duration(mins)}</td>
                      <td>{num(e.wh / 1000, 2)} kWh</td>
                      <td>{rate != null ? rupees((e.wh / 1000) * rate) : '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="soft">
          These are guesses from the size and shape of your <em>total</em> power. The meter does not know which appliance is which.
          Cost is the extra energy at your current rate.
        </p>
      </section>

      <section className="an-section">
        <h2>Power quality <span className="soft">(last 7 days)</span></h2>
        <PowerQuality q={q} />
      </section>

      <section className="an-section">
        <h2>Carbon footprint</h2>
        {co2 != null ? (
          <p>
            <strong className="q-big">{num(co2, 1)} kg CO₂</strong>{' '}
            <span className="soft">from the {num(d.kwh, 1)} kWh used in the last {d.days} days</span>
          </p>
        ) : <p className="soft">Set your tariff in Settings to see this.</p>}
        <p className="soft">
          This uses {tariff ? num(tariff.co2_kg_per_kwh, 2) : '–'} kg of CO₂ per kWh. India’s Central Electricity Authority publishes the national
          grid factor every year in its CO₂ Baseline Database, so check the latest edition and update the number in Settings.
          Your own state’s mix of power plants will differ from the national average.
        </p>
      </section>

      <section className="an-section about">
        <h2>About this data</h2>
        <ul>
          <li>Your meter reads every few seconds. Energy is stored per minute for 90 days; the detailed readings behind
            the power-quality section are kept for 7 days.</li>
          <li>Data coverage for this period: {num(coverage * 100)}%. Minutes when the device was offline count as zero, so energy can be slightly under-reported.</li>
          <li>Energy is power added up over time, not the meter’s own running total, so a device restart cannot break it.</li>
          <li>Resolution: voltage 0.1 V, current 1 mA, power 0.1 W, frequency 0.1 Hz. Very small loads (a few watts) may read as zero.</li>
          <li>Peak demand is the highest 15-minute average, the usual way utilities define a peak. Load factor is average power divided by that peak.</li>
          <li>Voltage limits follow the ±6% rule for low-voltage supply; the frequency band follows regulation 30 of the CERC Indian
            Electricity Grid Code, 2023 (49.900 to 50.050 Hz). The Good/Watch/Poor labels are WattWise’s own simple rules, not legal limits.</li>
        </ul>
      </section>
    </>
  );
}

// ---------- the page: loads data, then shows it ----------
export default function Analysis() {
  const { device } = useDevices();
  const deviceId = device?.id;
  const [days, setDays] = useState(7);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    if (!deviceId) return undefined;
    let alive = true;
    setState({ loading: true });
    Promise.all([
      supabase.rpc('analysis', { p_device: deviceId, p_days: days }),
      supabase.rpc('usage_summary', { p_device: deviceId }),
      supabase.from('tariffs').select('*').maybeSingle(),
      supabase.from('device_insights').select('always_on_w').eq('device_id', deviceId).maybeSingle(),
    ]).then(([a, s, t, i]) => {
      if (!alive) return;
      if (a.error) return setState({ error: a.error.message });
      setState({
        data: a.data,
        summary: s.data ?? null,
        tariff: t.data ?? null,
        alwaysOn: i.data?.always_on_w ?? null,
      });
    });
    return () => { alive = false; };
  }, [deviceId, days]);

  if (!device) {
    return (
      <>
        <h1>Analysis</h1>
        <p className="lead">Add a device to see your analysis. <Link to="/link">Add a device</Link></p>
      </>
    );
  }

  return (
    <>
      <h1>Analysis</h1>
      <p className="lead">What your data says about when, how, and at what cost you use power, and how healthy your supply is.</p>
      <div className="seg" role="group" aria-label="Period">
        <button aria-pressed={days === 7} onClick={() => setDays(7)}>7 days</button>
        <button aria-pressed={days === 30} onClick={() => setDays(30)}>30 days</button>
      </div>

      {state.error && <p className="msg msg-error" role="alert">{state.error}</p>}
      {state.loading && <p className="lead">Crunching your numbers…</p>}
      {state.data && (
        <AnalysisView d={state.data} summary={state.summary} tariff={state.tariff} alwaysOn={state.alwaysOn} />
      )}
    </>
  );
}
