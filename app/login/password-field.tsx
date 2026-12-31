"use client";

import { useState } from "react";

export function PasswordField({ name, label, autoComplete, describedBy, minLength = 12 }: {
  name: string;
  label: string;
  autoComplete: "new-password" | "current-password";
  describedBy?: string;
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  return <div className="password-field">
    <label htmlFor={name}>{label}</label>
    <div className="password-input">
      <input id={name} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete}
        minLength={minLength} maxLength={128} aria-describedby={describedBy} required />
      <button type="button" className="password-toggle" aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
        aria-controls={name} aria-pressed={visible} onClick={() => setVisible((current) => !current)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="m3 3 18 18" />}
        </svg>
      </button>
    </div>
  </div>;
}
