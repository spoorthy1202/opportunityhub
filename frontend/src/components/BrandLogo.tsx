export function BrandLogo({ size = 34 }: { size?: number }) {
  return (
    <>
      <span className="brand-emblem" aria-hidden="true">
        <svg
          width={size}
          height={Math.round(size * 0.8)}
          viewBox="0 0 120 96"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M19 60 C19 25 38 7 60 7 C82 7 101 25 101 60 C99.5 31 82 14.5 60 14.5 C38 14.5 20.5 31 19 60 Z"
            fill="#74825F"
          />
          <circle cx="34" cy="54" r="7.5" fill="#526A52" />
          <path d="M16 88 C16 71 25 63.5 37 63.5 C42 63.5 46 65 49 67.5 L49 88 Z" fill="#526A52" />
          <circle cx="86" cy="54" r="7.5" fill="#526A52" />
          <path d="M104 88 C104 71 95 63.5 83 63.5 C78 63.5 74 65 71 67.5 L71 88 Z" fill="#526A52" />
          <circle cx="60" cy="41.5" r="9.5" fill="#1B3B28" />
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M37 88 C37 64 46.5 54 60 54 C73.5 54 83 64 83 88 Z M52.5 67.5 C52.5 65.3 54.3 63.5 56.5 63.5 L63.5 63.5 C65.7 63.5 67.5 65.3 67.5 67.5 L67.5 70.5 L71.5 70.5 C73.4 70.5 75 72.1 75 74 L75 88 L45 88 L45 74 C45 72.1 46.6 70.5 48.5 70.5 L52.5 70.5 Z M56 67.5 L56 70.5 L64 70.5 L64 67.5 Z"
            fill="#1B3B28"
          />
        </svg>
      </span>
      <span className="brand-name">
        Opportunity<span className="brand-name-hub">Hub</span>
      </span>
    </>
  );
}
