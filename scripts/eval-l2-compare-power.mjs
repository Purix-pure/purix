// scripts/eval-l2-compare-power.mjs: prints the tables in docs/EVAL_L2_SCHEDULED.md (exact binomial sums over the rule in eval-l2-compare.mjs). No model, no input files.
import { fisherOneSidedLower } from "./eval-l2-compare.mjs";
// For baseline pass rate b (as counts), n runs per side, find the smallest candidate drop (in points) that triggers: drop>=10 and p<0.05.
// Also the false alarm rate when both sides truly have rate r: exact enumeration over binomials.
const binom = (n, k, p) => { let lc = 0; for (let i = 1; i <= n; i++) lc += Math.log(i); let a=0; for (let i=1;i<=k;i++) a+=Math.log(i); let b=0; for (let i=1;i<=n-k;i++) b+=Math.log(i); return Math.exp(lc-a-b + (k?k*Math.log(p):0) + ((n-k)?(n-k)*Math.log(1-p):0)); };
const trig = (a,n,c,m)=> 100*(a/n-c/m)>=10 && fisherOneSidedLower(a,n,c,m)<0.05;
console.log("n per side | smallest candidate pass count that fires when baseline is all-pass (n/n), as pass rate");
for (const n of [10,20,30,60,90,150]) {
  let best=null; for (let c=n;c>=0;c--) if (trig(n,n,c,n)) { best=c; break; }
  console.log(n, best===null?"never":`fires at ${best}/${n} = ${(100*best/n).toFixed(1)}% (drop ${(100-100*best/n).toFixed(1)} pts)`);
}
console.log("\nfalse alarm chance when both sides truly pass at rate r (exact):");
for (const n of [30,90]) for (const r of [0.95,0.9,0.8]) {
  let fa=0; for (let a=0;a<=n;a++) for (let c=0;c<=n;c++) if (trig(a,n,c,n)) fa+=binom(n,a,r)*binom(n,c,r);
  console.log(`n=${n} r=${r}: ${(100*fa).toFixed(2)}%`);
}
console.log("\npower: chance of firing when true rates are baseline rb and candidate rc, n per side");
for (const n of [30,90]) for (const [rb,rc] of [[0.95,0.8],[0.95,0.7],[0.9,0.7],[0.95,0.5]]) {
  let pw=0; for (let a=0;a<=n;a++) for (let c=0;c<=n;c++) if (trig(a,n,c,n)) pw+=binom(n,a,rb)*binom(n,c,rc);
  console.log(`n=${n} ${rb}->${rc}: ${(100*pw).toFixed(1)}%`);
}
