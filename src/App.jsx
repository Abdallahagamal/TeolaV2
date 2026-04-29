import { useState, useEffect, useRef, useCallback } from "react";

// ── Palette & fonts injected via style tag ──────────────────────────────────
const GLOBAL_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=Syne:wght@400;600;700;800&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --bg:       #080c10;
    --surface:  #0d1117;
    --border:   #1e2a38;
    --muted:    #2a3a50;
    --text:     #c9d8e8;
    --dim:      #4a6070;
    --accent:   #00e5ff;
    --gold:     #ffd166;
    --green:    #06d6a0;
    --red:      #ef476f;
    --purple:   #b388ff;
  }

  body { background: var(--bg); color: var(--text); font-family: 'Syne', sans-serif; }

  .mono { font-family: 'Space Mono', monospace; }

  @keyframes pulse-ring {
    0%   { box-shadow: 0 0 0 0 rgba(0,229,255,0.4); }
    70%  { box-shadow: 0 0 0 10px rgba(0,229,255,0); }
    100% { box-shadow: 0 0 0 0 rgba(0,229,255,0); }
  }
  @keyframes fadeIn { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
  @keyframes scanline {
    0%   { transform: translateY(-100%); }
    100% { transform: translateY(100vh); }
  }
  @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }
`;

// ── Pipeline definitions ───────────────────────────────────────────────────
//  Each node: { id, label, color, start, dur, deps, lane }
//  times in seconds (visual units)

const SEQ_NODES = [
  { id:"idx",  label:"Indexing",       color:"#b388ff", start:0,    dur:1.2, deps:[],       lane:0 },
  { id:"emb",  label:"Embedding",      color:"#b388ff", start:1.2,  dur:0.8, deps:["idx"],  lane:0 },
  { id:"qe",   label:"Query Embed",    color:"#ffd166", start:2.0,  dur:0.5, deps:["emb"],  lane:0 },
  { id:"srch", label:"Searching",      color:"#ffd166", start:2.5,  dur:0.4, deps:["qe"],   lane:0 },
  { id:"pre",  label:"Prefilling",     color:"#00e5ff", start:2.9,  dur:0.6, deps:["srch"], lane:0 },
  { id:"dec",  label:"Decoding",       color:"#06d6a0", start:3.5,  dur:0.9, deps:["pre"],  lane:0 },
];
const SEQ_TOTAL = 4.4;

const PAR_NODES = [
  { id:"idx",  label:"Indexing",       color:"#b388ff", start:0,    dur:1.2, deps:[],            lane:0 },
  { id:"emb",  label:"Embedding",      color:"#b388ff", start:0,    dur:0.8, deps:[],             lane:1 },
  { id:"pp0",  label:"Partial Prefill",color:"#00e5ff", start:0,    dur:0.4, deps:[],             lane:2 },
  { id:"qe",   label:"Query Embed",    color:"#ffd166", start:0.8,  dur:0.5, deps:["emb"],        lane:1 },
  { id:"srch", label:"Searching",      color:"#ffd166", start:1.3,  dur:0.4, deps:["qe","idx"],   lane:1 },
  { id:"pp1",  label:"Full Prefill",   color:"#00e5ff", start:1.3,  dur:0.35,deps:["srch","pp0"], lane:2 },
  { id:"dec",  label:"Decoding",       color:"#06d6a0", start:1.65, dur:0.9, deps:["pp1"],        lane:2 },
];
const PAR_TOTAL = 2.55;

const TOTAL_DURATION = SEQ_TOTAL; // scale reference

// ── Colours for lane labels ────────────────────────────────────────────────
const LANE_LABELS_SEQ = ["Pipeline"];
const LANE_LABELS_PAR = ["Indexing Engine","Embedding Engine","LLM Engine"];

// ── Utility ────────────────────────────────────────────────────────────────
function lerp(a, b, t) { return a + (b - a) * Math.max(0, Math.min(1, t)); }

// ══════════════════════════════════════════════════════════════════════════
//  GanttChart
// ══════════════════════════════════════════════════════════════════════════
function GanttChart({ nodes, totalTime, laneLabels, elapsed, scaleW }) {
  const PX_PER_SEC = scaleW / TOTAL_DURATION;
  const ROW_H = 38;
  const LABEL_W = 130;
  const lanes = [...new Set(nodes.map(n => n.lane))].sort();
  const height = lanes.length * (ROW_H + 8) + 24;

  return (
    <div style={{ width:"100%", overflowX:"auto" }}>
      <svg width={LABEL_W + scaleW + 20} height={height} style={{ fontFamily:"'Space Mono',monospace", fontSize:11 }}>
        {/* lane labels */}
        {lanes.map((lane, i) => (
          <text key={lane} x={LABEL_W - 8} y={i*(ROW_H+8) + ROW_H/2 + 5}
            textAnchor="end" fill="#4a6070" fontSize={10}>{laneLabels[lane] ?? `Lane ${lane}`}</text>
        ))}

        {/* lane backgrounds */}
        {lanes.map((lane, i) => (
          <rect key={lane} x={LABEL_W} y={i*(ROW_H+8)} width={scaleW} height={ROW_H}
            fill="#0d1117" rx={4} />
        ))}

        {/* elapsed cursor */}
        {elapsed >= 0 && (
          <line
            x1={LABEL_W + Math.min(elapsed, totalTime) * PX_PER_SEC}
            x2={LABEL_W + Math.min(elapsed, totalTime) * PX_PER_SEC}
            y1={0} y2={height - 24}
            stroke="rgba(255,255,255,0.25)" strokeWidth={1.5} strokeDasharray="4 3"
          />
        )}

        {/* bars */}
        {nodes.map((node) => {
          const laneIdx = lanes.indexOf(node.lane);
          const x = LABEL_W + node.start * PX_PER_SEC;
          const w = node.dur * PX_PER_SEC;
          const y = laneIdx * (ROW_H + 8);
          const progress = Math.max(0, Math.min(1, (elapsed - node.start) / node.dur));
          const active = elapsed >= node.start && elapsed < node.start + node.dur;
          const done   = elapsed >= node.start + node.dur;

          return (
            <g key={node.id}>
              {/* track */}
              <rect x={x} y={y+4} width={w} height={ROW_H-8}
                fill={node.color + "18"} rx={4}
                stroke={node.color + "40"} strokeWidth={1} />
              {/* fill */}
              <rect x={x} y={y+4} width={w * progress} height={ROW_H-8}
                fill={node.color + (done ? "80" : "60")} rx={4} />
              {/* active glow border */}
              {active && (
                <rect x={x} y={y+4} width={w} height={ROW_H-8}
                  fill="none" rx={4}
                  stroke={node.color} strokeWidth={1.5}
                  style={{ filter:`drop-shadow(0 0 4px ${node.color})` }} />
              )}
              {/* label */}
              {w > 40 && (
                <text x={x + w/2} y={y + ROW_H/2 + 4}
                  textAnchor="middle" fill={done ? node.color : "#c9d8e8"}
                  fontSize={9} fontWeight={active ? "700" : "400"}>
                  {node.label}
                </text>
              )}
            </g>
          );
        })}

        {/* time axis */}
        {Array.from({ length: Math.ceil(TOTAL_DURATION * 2) + 1 }, (_, i) => i * 0.5).map(t => (
          <g key={t}>
            <line x1={LABEL_W + t*PX_PER_SEC} x2={LABEL_W + t*PX_PER_SEC}
              y1={height-20} y2={height-14} stroke="#2a3a50" />
            <text x={LABEL_W + t*PX_PER_SEC} y={height-4}
              textAnchor="middle" fill="#2a3a50" fontSize={9}>{t.toFixed(1)}s</text>
          </g>
        ))}

        {/* total marker */}
        <line x1={LABEL_W + totalTime*PX_PER_SEC} x2={LABEL_W + totalTime*PX_PER_SEC}
          y1={0} y2={height-24} stroke="#ef476f" strokeWidth={1.5} strokeDasharray="3 3"
          style={{ filter:"drop-shadow(0 0 3px #ef476f)" }} />
        <text x={LABEL_W + totalTime*PX_PER_SEC + 3} y={12}
          fill="#ef476f" fontSize={9} fontFamily="'Space Mono',monospace">
          {totalTime.toFixed(2)}s
        </text>
      </svg>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
//  NodeGraph  — simple DAG drawn on canvas
// ══════════════════════════════════════════════════════════════════════════
function NodeGraph({ nodes, elapsed, title, accent }) {
  // position nodes in a grid by lane + order within lane
  const byLane = {};
  nodes.forEach(n => { (byLane[n.lane] = byLane[n.lane] || []).push(n); });
  const laneCount = Object.keys(byLane).length;

  const W = 340, H = 200;
  const laneH = H / laneCount;

  const positions = {};
  Object.entries(byLane).forEach(([lane, ns]) => {
    const sorted = [...ns].sort((a,b) => a.start - b.start);
    sorted.forEach((n, i) => {
      positions[n.id] = {
        x: 40 + (i / Math.max(sorted.length - 1, 1)) * (W - 80),
        y: (+lane + 0.5) * laneH,
      };
    });
  });

  return (
    <div style={{ position:"relative" }}>
      <div style={{ fontSize:11, color: accent, fontFamily:"'Space Mono',monospace",
        marginBottom:8, letterSpacing:2, textTransform:"uppercase" }}>{title}</div>
      <svg width={W} height={H} style={{ background:"#080c10", borderRadius:8,
        border:"1px solid #1e2a38", display:"block" }}>

        {/* edges */}
        {nodes.map(node =>
          node.deps.map(depId => {
            const from = positions[depId];
            const to   = positions[node.id];
            if (!from || !to) return null;
            const done = elapsed >= node.start;
            return (
              <line key={`${depId}-${node.id}`}
                x1={from.x} y1={from.y} x2={to.x} y2={to.y}
                stroke={done ? accent + "60" : "#1e2a38"}
                strokeWidth={done ? 1.5 : 1}
                strokeDasharray={done ? "none" : "4 3"} />
            );
          })
        )}

        {/* nodes */}
        {nodes.map(node => {
          const pos = positions[node.id];
          const active = elapsed >= node.start && elapsed < node.start + node.dur;
          const done   = elapsed >= node.start + node.dur;
          const r = 20;
          return (
            <g key={node.id} transform={`translate(${pos.x},${pos.y})`}>
              <circle r={r}
                fill={done ? node.color + "30" : active ? node.color + "20" : "#0d1117"}
                stroke={done ? node.color : active ? node.color : "#2a3a50"}
                strokeWidth={active ? 2 : 1}
                style={active ? { animation:"pulse-ring 1s infinite", filter:`drop-shadow(0 0 6px ${node.color})` } : {}}
              />
              <text textAnchor="middle" dominantBaseline="middle"
                fontSize={7} fontFamily="'Space Mono',monospace"
                fill={done ? node.color : active ? "#fff" : "#4a6070"}
                fontWeight={active ? "700" : "400"}>
                {node.label.split(" ").map((w,i) => (
                  <tspan key={i} x={0} dy={i === 0 ? (node.label.includes(" ") ? -5 : 0) : 10}>{w}</tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
//  SpeedupBadge
// ══════════════════════════════════════════════════════════════════════════
function SpeedupBadge({ seqElapsed, parElapsed, done }) {
  if (!done && seqElapsed < 0.1) return null;
  const seqT = Math.min(seqElapsed, SEQ_TOTAL);
  const parT = Math.min(parElapsed, PAR_TOTAL);
  if (parT < 0.05) return null;
  const ratio = seqT / parT;

  return (
    <div style={{
      display:"inline-flex", alignItems:"center", gap:8,
      background:"#06d6a010", border:"1px solid #06d6a040",
      borderRadius:8, padding:"8px 16px",
      animation:"fadeIn 0.4s ease",
    }}>
      <span style={{ color:"#06d6a0", fontFamily:"'Space Mono',monospace", fontSize:22, fontWeight:700 }}>
        {ratio.toFixed(2)}×
      </span>
      <span style={{ color:"#4a6070", fontSize:12 }}>speedup</span>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
//  Main App
// ══════════════════════════════════════════════════════════════════════════
export default function TeolaDemo() {
  const [running, setRunning]       = useState(false);
  const [seqElapsed, setSeqElapsed] = useState(-1);
  const [parElapsed, setParElapsed] = useState(-1);
  const [done, setDone]             = useState(false);
  const [speed, setSpeed]           = useState(1);
  const startRef = useRef(null);
  const rafRef   = useRef(null);
  const containerRef = useRef(null);
  const [chartW, setChartW]         = useState(460);

  useEffect(() => {
    const obs = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width ?? 460;
      setChartW(Math.max(200, w - 160));
    });
    if (containerRef.current) obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  const reset = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    setRunning(false);
    setSeqElapsed(-1);
    setParElapsed(-1);
    setDone(false);
    startRef.current = null;
  }, []);

  const run = useCallback(() => {
    reset();
    setTimeout(() => {
      setRunning(true);
      setDone(false);
      startRef.current = performance.now();

      const tick = (now) => {
        const raw = (now - startRef.current) / 1000 * speed;
        setSeqElapsed(Math.min(raw, SEQ_TOTAL + 0.3));
        setParElapsed(Math.min(raw, PAR_TOTAL + 0.3));
        if (raw < Math.max(SEQ_TOTAL, PAR_TOTAL) + 0.5) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          setRunning(false);
          setDone(true);
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    }, 50);
  }, [reset, speed]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // section style helpers
  const card = (accent) => ({
    background:"#0d1117",
    border:`1px solid ${accent}30`,
    borderRadius:12,
    padding:20,
    flex:1,
    minWidth:0,
  });

  return (
    <>
      <style>{GLOBAL_STYLE}</style>
      <div style={{ minHeight:"100vh", background:"var(--bg)", padding:"24px 20px" }}>

        {/* ── Header ── */}
        <div style={{ marginBottom:32, textAlign:"center", position:"relative" }}>
          <div style={{ fontSize:11, letterSpacing:4, color:"var(--accent)",
            fontFamily:"'Space Mono',monospace", marginBottom:8, textTransform:"uppercase" }}>
            Research Demo · CUHK
          </div>
          <h1 style={{ fontSize:"clamp(24px,4vw,42px)", fontWeight:800, color:"#fff",
            letterSpacing:-1, lineHeight:1.1 }}>
            Teola
            <span style={{ color:"var(--accent)" }}> /</span> End-to-End
          </h1>
          <p style={{ color:"var(--dim)", fontSize:13, marginTop:6, fontFamily:"'Space Mono',monospace" }}>
            Primitive-level orchestration vs. module-level chaining
          </p>
        </div>

        {/* ── Controls ── */}
        <div style={{ display:"flex", justifyContent:"center", gap:12, marginBottom:32, flexWrap:"wrap" }}>
          <button onClick={run} disabled={running}
            style={{
              background: running ? "#0d1117" : "var(--accent)",
              color: running ? "var(--dim)" : "#000",
              border:"none", borderRadius:8, padding:"10px 28px",
              fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:14,
              cursor: running ? "not-allowed" : "pointer",
              transition:"all 0.2s",
            }}>
            {running ? "● Running…" : "▶  Run Demo"}
          </button>
          <button onClick={reset}
            style={{
              background:"transparent", color:"var(--dim)",
              border:"1px solid var(--border)", borderRadius:8,
              padding:"10px 20px", fontFamily:"'Syne',sans-serif",
              fontSize:13, cursor:"pointer",
            }}>
            Reset
          </button>

          {/* speed */}
          <div style={{ display:"flex", alignItems:"center", gap:8,
            border:"1px solid var(--border)", borderRadius:8, padding:"6px 14px" }}>
            <span style={{ fontSize:11, color:"var(--dim)", fontFamily:"'Space Mono',monospace" }}>speed</span>
            {[0.5,1,2].map(s => (
              <button key={s} onClick={() => setSpeed(s)}
                style={{
                  background: speed===s ? "var(--accent)20" : "transparent",
                  color: speed===s ? "var(--accent)" : "var(--dim)",
                  border: speed===s ? "1px solid var(--accent)50" : "1px solid transparent",
                  borderRadius:6, padding:"3px 10px", fontSize:12,
                  fontFamily:"'Space Mono',monospace", cursor:"pointer",
                }}>
                {s}×
              </button>
            ))}
          </div>

          {/* speedup badge */}
          <SpeedupBadge seqElapsed={seqElapsed} parElapsed={parElapsed} done={done} />
        </div>

        {/* ── Two-column panels ── */}
        <div style={{ display:"flex", gap:16, flexWrap:"wrap", marginBottom:28 }}>

          {/* Sequential */}
          <div style={card("var(--red)")}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
              <div>
                <div style={{ fontSize:11, color:"var(--red)", fontFamily:"'Space Mono',monospace",
                  letterSpacing:2, textTransform:"uppercase" }}>Module-Level (Baseline)</div>
                <div style={{ fontSize:18, fontWeight:700, color:"#fff", marginTop:2 }}>Sequential Chain</div>
              </div>
              <div style={{ fontFamily:"'Space Mono',monospace", textAlign:"right" }}>
                <div style={{ fontSize:22, color: seqElapsed >= SEQ_TOTAL ? "var(--red)" : "var(--text)",
                  fontWeight:700 }}>
                  {seqElapsed < 0 ? "—" : `${Math.min(seqElapsed, SEQ_TOTAL).toFixed(2)}s`}
                </div>
                <div style={{ fontSize:10, color:"var(--dim)" }}>total: {SEQ_TOTAL}s</div>
              </div>
            </div>
            <NodeGraph nodes={SEQ_NODES} elapsed={seqElapsed} title="Execution DAG" accent="var(--red)" />
          </div>

          {/* Primitive-level */}
          <div style={card("var(--accent)")}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
              <div>
                <div style={{ fontSize:11, color:"var(--accent)", fontFamily:"'Space Mono',monospace",
                  letterSpacing:2, textTransform:"uppercase" }}>Teola · Primitive-Level</div>
                <div style={{ fontSize:18, fontWeight:700, color:"#fff", marginTop:2 }}>Parallel Dataflow</div>
              </div>
              <div style={{ fontFamily:"'Space Mono',monospace", textAlign:"right" }}>
                <div style={{ fontSize:22, color: parElapsed >= PAR_TOTAL ? "var(--accent)" : "var(--text)",
                  fontWeight:700 }}>
                  {parElapsed < 0 ? "—" : `${Math.min(parElapsed, PAR_TOTAL).toFixed(2)}s`}
                </div>
                <div style={{ fontSize:10, color:"var(--dim)" }}>total: {PAR_TOTAL}s</div>
              </div>
            </div>
            <NodeGraph nodes={PAR_NODES} elapsed={parElapsed} title="Execution DAG" accent="var(--accent)" />
          </div>
        </div>

        {/* ── Gantt section ── */}
        <div ref={containerRef} style={{ background:"#0d1117", border:"1px solid var(--border)",
          borderRadius:12, padding:20, marginBottom:20 }}>
          <div style={{ fontSize:11, color:"var(--gold)", fontFamily:"'Space Mono',monospace",
            letterSpacing:2, textTransform:"uppercase", marginBottom:16 }}>
            Gantt Timeline
          </div>

          <div style={{ marginBottom:18 }}>
            <div style={{ fontSize:11, color:"var(--red)", fontFamily:"'Space Mono',monospace",
              marginBottom:8, letterSpacing:1 }}>▸ Sequential (baseline)</div>
            <GanttChart nodes={SEQ_NODES} totalTime={SEQ_TOTAL}
              laneLabels={LANE_LABELS_SEQ}
              elapsed={seqElapsed} scaleW={chartW} />
          </div>

          <div style={{ height:1, background:"var(--border)", marginBottom:18 }} />

          <div>
            <div style={{ fontSize:11, color:"var(--accent)", fontFamily:"'Space Mono',monospace",
              marginBottom:8, letterSpacing:1 }}>▸ Teola (primitive-level)</div>
            <GanttChart nodes={PAR_NODES} totalTime={PAR_TOTAL}
              laneLabels={LANE_LABELS_PAR}
              elapsed={parElapsed} scaleW={chartW} />
          </div>
        </div>

        {/* ── Legend ── */}
        <div style={{ display:"flex", gap:16, flexWrap:"wrap", justifyContent:"center" }}>
          {[
            { color:"#b388ff", label:"Indexing / Embedding" },
            { color:"#ffd166", label:"Query / Search" },
            { color:"#00e5ff", label:"LLM Prefilling" },
            { color:"#06d6a0", label:"LLM Decoding" },
          ].map(({ color, label }) => (
            <div key={label} style={{ display:"flex", alignItems:"center", gap:6 }}>
              <div style={{ width:10, height:10, borderRadius:2, background:color }} />
              <span style={{ fontSize:11, color:"var(--dim)", fontFamily:"'Space Mono',monospace" }}>{label}</span>
            </div>
          ))}
        </div>

        {/* ── Key insight callout ── */}
        {done && (
          <div style={{
            marginTop:24, background:"#06d6a008",
            border:"1px solid #06d6a030", borderRadius:12,
            padding:20, textAlign:"center",
            animation:"fadeIn 0.5s ease",
          }}>
            <div style={{ fontSize:13, color:"var(--dim)", fontFamily:"'Space Mono',monospace", marginBottom:6 }}>
              Key insight
            </div>
            <div style={{ fontSize:15, color:"var(--text)", lineHeight:1.6 }}>
              By decomposing modules into <span style={{ color:"var(--accent)" }}>task primitives</span> and
              exposing their dependencies explicitly, Teola runs{" "}
              <span style={{ color:"var(--green)", fontWeight:700 }}>Indexing + Embedding + Partial Prefilling</span>{" "}
              concurrently — unlocking parallelism that coarse-grained frameworks cannot see.
            </div>
          </div>
        )}

        <div style={{ marginTop:32, textAlign:"center", fontSize:10,
          color:"var(--muted)", fontFamily:"'Space Mono',monospace" }}>
          Teola · arXiv:2407.00326 · Visualization demo — timings are illustrative
        </div>
      </div>
    </>
  );
}
