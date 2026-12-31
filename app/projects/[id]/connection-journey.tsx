"use client";

import { useId, useState, type ReactNode } from "react";
import { ArrowDown, Braces, ChevronLeft, ChevronRight, Database, GitFork, Info } from "lucide-react";
import type { FlowAnalysis } from "@/lib/analysis-flow";
import { connectionJourney } from "@/lib/flow-journey";

export function ConnectionJourney({route,operation,link,source}:{
  route:FlowAnalysis["routes"][number]; operation:FlowAnalysis["operations"][number]; link:FlowAnalysis["links"][number];
  source:(path:string,line:number,end?:number)=>ReactNode;
}) {
  const [selected,setSelected]=useState(0);
  const id=useId();
  const steps=connectionJourney(route,operation,link);
  if(link.basis==="import-reachability") return null;
  if(!steps.length) return <p className="journey-unavailable"><Info size={15}/>A detailed call path is unavailable in this snapshot. The database call has source evidence below; run updated analysis to request handler and helper steps.</p>;
  const active=Math.min(selected,steps.length-1);
  const helpers=steps.filter(step=>step.kind==="helper").length;
  return <section className="request-journey" aria-label={`Request journey to ${operation.target}.${operation.operation}`}>
    <header className="request-journey-head"><div><span className="journey-eyebrow">READ THIS CONNECTION</span><h5>API → handler → helper → database</h5><p>Select a step to understand its role and open its exact source lines.</p></div><span className="subtle-badge">Connected in source</span></header>
    <div className="request-journey-layout">
      <ol className="request-journey-steps" aria-label="API to database connection">
        {steps.map((step,index)=>{
          const Icon=step.kind==="route"?GitFork:step.kind==="database"?Database:Braces;
          return <li key={index} data-kind={step.kind}><button type="button" id={`${id}-step-${index}`} aria-current={active===index?"step":undefined} aria-controls={`${id}-panel-${index}`} onClick={()=>setSelected(index)}>
            <span className="journey-step-number">{index+1}</span><span className="journey-step-text"><span><Icon size={13}/>{step.label}</span><strong>{step.name}</strong><small>{step.sources[0].path}:{step.sources[0].line}</small></span><ChevronRight className="journey-step-chevron" size={15}/>
          </button>{index<steps.length-1&&<ArrowDown className="journey-step-arrow" size={16} aria-hidden="true"/>}</li>;
        })}
      </ol>
      <div className="request-journey-inspector">
        {steps.map((step,index)=><div key={index} id={`${id}-panel-${index}`} role="region" aria-labelledby={`${id}-step-${index}`} hidden={active!==index}>
          <span className="journey-eyebrow">STEP {index+1} OF {steps.length} · {step.label}</span><h6>{step.name}</h6><p className="journey-step-explanation">{step.explanation}</p>
          <dl className="journey-evidence">{step.sources.map((item,sourceIndex)=><div key={sourceIndex}><dt>{item.label}</dt><dd>{source(item.path,item.line,item.end_line)}</dd></div>)}</dl>
          {step.kind==="handler"&&!helpers&&<p className="journey-direct-note">No separate helper function was traced for this database call.</p>}
        </div>)}
        <div className="journey-navigation"><span aria-live="polite" aria-atomic="true">Step {active+1} of {steps.length}</span><div><button type="button" className="secondary small-button" aria-label="Previous flow step" disabled={active===0} onClick={()=>setSelected(active-1)}><ChevronLeft size={14}/>Previous</button><button type="button" className="secondary small-button" aria-label="Next flow step" disabled={active===steps.length-1} onClick={()=>setSelected(active+1)}>Next<ChevronRight size={14}/></button></div></div>
      </div>
    </div>
    <p className="journey-boundary"><Info size={14}/>This is a path found by reading code. Conditions, errors or runtime behavior may stop it before the database call.</p>
  </section>;
}
