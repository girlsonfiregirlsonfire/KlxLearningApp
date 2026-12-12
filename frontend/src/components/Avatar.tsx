import React from 'react';
import { Gender } from '../types/api';

/**
 * Avatar illustré (SVG, sans image externe): femme ou homme selon la colonne Gender du fichier RH.
 * Même teint pour tous; cheveux et tenue sont dérivés du nom: chaque personne garde toujours le même avatar.
 * Genre inconnu: initiales.
 */

// Même teint pour tout le monde (choix produit); cheveux, tenue et fond varient selon le nom.
const SKIN_TONE = '#f2c9a5';
const HAIR = ['#2b1d14', '#4a3123', '#7b4a2a', '#c58c46', '#1f2937', '#a8552e'];
const OUTFIT = ['#157aa9', '#3bb4e5', '#135f83', '#0f766e', '#7c3aed', '#be185d', '#475569'];
const BG = ['#d7effa', '#e0f2fe', '#ede9fe', '#fce7f3', '#dcfce7', '#fef3c7', '#e2e8f0'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const pick = <T,>(arr: T[], h: number, salt: number): T => arr[(h >>> salt) % arr.length];

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

export const Avatar: React.FC<{ name: string; gender?: Gender | string; size?: number; className?: string }> = ({
  name,
  gender,
  size = 40,
  className = '',
}) => {
  const h = hash(name || '?');
  const skin = SKIN_TONE;
  const hair = pick(HAIR, h, 3);
  const outfit = pick(OUTFIT, h, 6);
  const bg = pick(BG, h, 9);
  const clip = `av-${h.toString(36)}`;
  const label = `${name}${gender ? ` (${gender === 'Female' ? 'woman' : gender === 'Male' ? 'man' : gender})` : ''}`;

  if (gender !== 'Female' && gender !== 'Male') {
    return (
      <span
        role="img"
        aria-label={name}
        className={`inline-grid place-items-center rounded-full font-semibold text-white shrink-0 ${className}`}
        style={{ width: size, height: size, background: outfit, fontSize: size * 0.36 }}
      >
        {initials(name)}
      </span>
    );
  }

  const female = gender === 'Female';
  const beard = !female && (h >>> 12) % 4 === 0;
  const glasses = (h >>> 15) % 5 === 0;
  const earrings = female && (h >>> 18) % 2 === 0;
  const bun = female && (h >>> 20) % 3 === 0;

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role="img"
      aria-label={label}
      className={`shrink-0 rounded-full ${className}`}
    >
      <title>{label}</title>
      <defs>
        <clipPath id={clip}>
          <circle cx="32" cy="32" r="32" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="64" height="64" fill={bg} />
        {/* Cheveux longs derrière la tête */}
        {female && !bun && <path d="M15 31C14 14 50 13 49 31L52 54C44 59 20 59 12 54Z" fill={hair} />}
        {female && bun && <circle cx="32" cy="12" r="7" fill={hair} />}
        {/* Cou et tenue */}
        <rect x="27" y="38" width="10" height="10" rx="3" fill={skin} />
        <rect x="27" y="41" width="10" height="5" fill="#000" opacity="0.08" />
        <path d="M9 64C9 51 21 46 32 46C43 46 55 51 55 64Z" fill={outfit} />
        {female ? (
          <path d="M25 46.5Q32 52 39 46.5" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.6" fill="none" />
        ) : (
          <>
            <path d="M26.5 46L32 53L37.5 46Z" fill="#fff" />
            <path d="M31 49.5L32 58L33 49.5L32 48Z" fill="#0b3247" opacity="0.8" />
          </>
        )}
        {/* Visage */}
        <ellipse cx="32" cy="29.5" rx="11" ry="12.5" fill={skin} />
        <ellipse cx="21.3" cy="31" rx="1.8" ry="2.6" fill={skin} />
        <ellipse cx="42.7" cy="31" rx="1.8" ry="2.6" fill={skin} />
        {earrings && (
          <>
            <circle cx="21.3" cy="35" r="1.3" fill="#f59e0b" />
            <circle cx="42.7" cy="35" r="1.3" fill="#f59e0b" />
          </>
        )}
        {/* Cheveux avant */}
        {female ? (
          <path d="M20.5 29C19.5 15 44.5 14 43.5 29C40 21.5 30 19.5 24 25C22.5 26.5 21.5 27.5 20.5 29Z" fill={hair} />
        ) : (
          <path d="M20.5 27C19.5 14.5 44.5 14 43.5 27C42 21.5 37 19.5 31 20C26 20.5 22.5 23 20.5 27Z" fill={hair} />
        )}
        {beard && <path d="M21.5 31C22 44.5 42 44.5 42.5 31C41 39 36 41 32 41C28 41 23 39 21.5 31Z" fill={hair} opacity="0.92" />}
        {/* Yeux, sourcils, bouche */}
        <circle cx="27.8" cy="30" r="1.35" fill="#1f2937" />
        <circle cx="36.2" cy="30" r="1.35" fill="#1f2937" />
        <path d="M25.8 26.6Q27.8 25.6 29.8 26.4M34.2 26.4Q36.2 25.6 38.2 26.6" stroke={hair} strokeWidth="1" fill="none" strokeLinecap="round" />
        {glasses && (
          <g stroke="#334155" strokeWidth="0.9" fill="none">
            <circle cx="27.8" cy="30" r="3.4" />
            <circle cx="36.2" cy="30" r="3.4" />
            <path d="M31.2 30H32.8" />
          </g>
        )}
        <path d="M28.8 35.4Q32 38.2 35.2 35.4" stroke={beard ? '#fff' : '#9f1239'} strokeOpacity={beard ? 0.8 : 0.7} strokeWidth="1.3" fill="none" strokeLinecap="round" />
        {female && (
          <>
            <circle cx="25" cy="34" r="1.8" fill="#fb7185" opacity="0.25" />
            <circle cx="39" cy="34" r="1.8" fill="#fb7185" opacity="0.25" />
          </>
        )}
      </g>
    </svg>
  );
};
