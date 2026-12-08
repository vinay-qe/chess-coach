/** Single Crowned King (♔) brand emblem — white king silhouette with Tournament Gold crown & base. */
export function CrownedKingEmblem({
  className = "h-5 w-5",
}: {
  className?: string;
}) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5v3.5M10.25 4.25h3.5"
        stroke="#F59E0B"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M5 14.5 3.8 8.8l4.4 2.6L12 7l3.8 4.4 4.4-2.6-1.2 5.7H5Z"
        fill="#FFFFFF"
        stroke="#FFFFFF"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 17.2h13M4.5 20h15"
        stroke="#F59E0B"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
