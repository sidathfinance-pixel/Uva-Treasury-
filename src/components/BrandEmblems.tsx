import React from 'react';

interface EmblemProps {
  className?: string;
  label?: string;
}

export const OFFICIAL_LOGO_PATH =
  '/assets/aistudio/WhatsApp_Image_2026-12-16_at_11.01.55_AM_d8e74273.jpeg';

export const UVA_FLAG_PATH =
  '/assets/aistudio/Flag_of_the_Uva_Province__Sri_Lanka_.svg_f5acfef7.webp';

/**
 * Official Uva Provincial Treasury / Office Circular Seal provided by the user.
 */
export const OfficialOfficeLogo: React.FC<EmblemProps> = ({
  className = 'w-14 h-14',
  label = 'ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය — Uva Provincial Treasury',
}) => (
  <img
    src={OFFICIAL_LOGO_PATH}
    alt={label}
    title={label}
    className={`rounded-full object-cover bg-white ring-2 ring-amber-400 shadow-md ${className}`}
  />
);

/**
 * Official Flag of Uva Province, Sri Lanka provided by the user.
 */
export const UvaProvincialFlag: React.FC<EmblemProps> = ({
  className = 'w-16 h-11',
  label = 'Uva Provincial Flag',
}) => (
  <img
    src={UVA_FLAG_PATH}
    alt={label}
    title={label}
    className={`rounded-[3px] object-contain bg-[#CE1126] ring-1 ring-amber-400/70 shadow-md ${className}`}
  />
);
