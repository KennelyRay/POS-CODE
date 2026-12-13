import React, { useState } from 'react';
import { Box, SxProps, Theme } from '@mui/material';
import { alpha } from '@mui/material/styles';

type Props = {
  /** From pictureUrl(); null shows the fallback */
  src: string | null;
  /** Shown when there is no picture, or it can't be loaded (e.g. its file is missing on this computer) */
  fallback: React.ReactNode;
  sx?: SxProps<Theme>;
};

/** A product's picture on a white square, or its category icon on the usual tinted one. */
const ProductPicture: React.FC<Props> = ({ src, fallback, sx }) => {
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = src !== null && failed !== src;
  return (
    <Box
      sx={[
        {
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          flexShrink: 0,
          color: 'primary.main',
          bgcolor: showPicture ? '#fff' : (t: Theme) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.16 : 0.1),
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {showPicture ? (
        <img
          src={src!}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(src)}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        />
      ) : (
        fallback
      )}
    </Box>
  );
};

export default ProductPicture;
