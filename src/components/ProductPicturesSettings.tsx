import React, { useContext, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Switch,
  Typography,
} from '@mui/material';
import { DeleteOutline as DeleteIcon, PhotoLibraryOutlined as PicturesIcon } from '@mui/icons-material';
import { ProductsContext } from '../App';
import { useNotify } from '../contexts/NotificationContext';
import { ipcErrorMessage } from '../utils/ipcError';
import {
  assignPictures,
  ImportedPictures,
  matchPictures,
  PictureMatch,
  pictureUrl,
  picturesAvailable,
  picturesCopied,
  removeAllPictures,
  setShowPictures,
  useProductPictures,
} from '../utils/productPictures';
import ProductPicture from './ProductPicture';

type PanelComponent = React.FC<{ title: string; children: React.ReactNode; tone?: 'error' }>;

type Review = { imported: ImportedPictures; matches: PictureMatch[] };

const MatchRow = React.memo(function MatchRow({
  match,
  src,
  ticked,
  onToggle,
}: {
  match: PictureMatch;
  src: string | null;
  ticked: boolean;
  onToggle: (productId: string) => void;
}) {
  return (
    <Box
      component="label"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        py: 0.75,
        px: 1,
        borderRadius: '8px',
        cursor: 'pointer',
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      <input type="checkbox" checked={ticked} onChange={() => onToggle(match.productId)} style={{ width: 18, height: 18, flexShrink: 0 }} />
      <ProductPicture src={src} fallback={null} sx={{ width: 48, height: 48, borderRadius: '8px', border: 1, borderColor: 'divider' }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600} noWrap title={match.productName}>
          {match.productName}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" noWrap title={match.file}>
          {match.reason}
          {match.current && ' · Replaces its current picture'}
        </Typography>
      </Box>
    </Box>
  );
});

const MatchGroup: React.FC<{
  title: string;
  hint: string;
  matches: PictureMatch[];
  ticked: Set<string>;
  revision: number;
  onToggle: (productId: string) => void;
  onSetAll: (ids: string[], on: boolean) => void;
}> = ({ title, hint, matches, ticked, revision, onToggle, onSetAll }) => {
  if (!matches.length) return null;
  const ids = matches.map((m) => m.productId);
  const allTicked = ids.every((id) => ticked.has(id));
  return (
    <Box sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
        <Box>
          <Typography variant="subtitle2">
            {title} ({matches.length.toLocaleString()})
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {hint}
          </Typography>
        </Box>
        <Button size="small" onClick={() => onSetAll(ids, !allTicked)}>
          {allTicked ? 'Untick all' : 'Tick all'}
        </Button>
      </Box>
      {matches.map((match) => (
        <MatchRow key={match.productId} match={match} src={pictureUrl(match.file, revision)} ticked={ticked.has(match.productId)} onToggle={onToggle} />
      ))}
    </Box>
  );
};

/** Settings → Product pictures: import a folder, check the matches, show or hide, remove. */
const ProductPicturesSettings: React.FC<{ Panel: PanelComponent }> = ({ Panel }) => {
  const { products } = useContext(ProductsContext);
  const notify = useNotify();
  const pictures = useProductPictures();
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [confirmRemove, setConfirmRemove] = useState(false);

  const withPicture = useMemo(() => products.filter((p) => pictures.pictures[p.id]).length, [products, pictures]);

  const importFolder = async () => {
    setBusy(true);
    try {
      const imported = await window.electronAPI.importPicturesFolder();
      if (!imported) return;
      picturesCopied();
      if (!imported.files.length) {
        notify('No pictures in that folder. Pictures need to be JPG, PNG, WebP, GIF or BMP files.', 'warning');
        return;
      }
      const matches = matchPictures(products, imported.files, imported.manifest, pictures.pictures);
      // A product that already has a different picture keeps it unless the user ticks it
      setTicked(new Set(matches.filter((m) => m.sure && !m.current).map((m) => m.productId)));
      setReview({ imported, matches });
    } catch (error) {
      notify(`Couldn’t import the pictures. ${ipcErrorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggle = React.useCallback((productId: string) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }, []);

  const setAll = (ids: string[], on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const apply = () => {
    if (!review) return;
    const chosen = review.matches.filter((m) => ticked.has(m.productId));
    assignPictures(chosen.map(({ productId, file }) => ({ productId, file })));
    setReview(null);
    notify(`Pictures set for ${chosen.length.toLocaleString()} product${chosen.length === 1 ? '' : 's'}.`, 'success');
  };

  const removeAll = async () => {
    setBusy(true);
    try {
      await removeAllPictures();
      setConfirmRemove(false);
      notify('All product pictures removed.', 'success');
    } catch (error) {
      notify(`Couldn’t remove the pictures. ${ipcErrorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!picturesAvailable()) {
    return (
      <Panel title="Pictures">
        <Typography variant="body2" color="text.secondary">
          Product pictures work in the desktop app.
        </Typography>
      </Panel>
    );
  }

  const sure = review?.matches.filter((m) => m.sure) ?? [];
  const possible = review?.matches.filter((m) => !m.sure) ?? [];
  // Pictures that neither match now nor are already in use
  const used = new Set([...(review?.matches.map((m) => m.file) ?? []), ...Object.values(pictures.pictures)]);
  const unmatched = review ? review.imported.files.filter((f) => !used.has(f)).length : 0;

  return (
    <>
      <Panel title={`${withPicture.toLocaleString()} of ${products.length.toLocaleString()} products have a picture`}>
        <Typography variant="body2" color="text.secondary" component="div" sx={{ mb: 1.5 }}>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Plug in the USB drive with the picture folder.</li>
            <li>Choose the folder. The pictures are copied into the app, so the drive can be removed afterwards.</li>
            <li>Check the matches, then apply them. Pictures are matched by the list that came with them (manifest.csv), then by product name.</li>
          </ol>
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Button variant="contained" startIcon={<PicturesIcon />} disabled={busy} onClick={importFolder}>
            {busy ? 'Copying pictures…' : 'Import pictures folder…'}
          </Button>
          <Button color="error" startIcon={<DeleteIcon />} disabled={busy || pictures.count === 0} onClick={() => setConfirmRemove(true)}>
            Remove all pictures…
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
          To give one product its own picture, open it in Products and choose Add picture.
        </Typography>
      </Panel>

      <Panel title="Display">
        <FormControlLabel
          control={<Switch checked={pictures.show} onChange={(e) => setShowPictures(e.target.checked)} />}
          label={
            <Box>
              <Typography variant="body2">Show product pictures</Typography>
              <Typography variant="caption" color="text.secondary">
                On the basket’s product tiles, in search results and in the products list.
              </Typography>
            </Box>
          }
        />
      </Panel>

      <Dialog open={review !== null} onClose={() => setReview(null)} maxWidth="sm" fullWidth scroll="paper">
        <DialogTitle>Check the picture matches</DialogTitle>
        <DialogContent dividers>
          {review && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Copied {review.imported.files.length.toLocaleString()} picture{review.imported.files.length === 1 ? '' : 's'}.
                {review.imported.skipped > 0 && ` ${review.imported.skipped} file${review.imported.skipped === 1 ? ' was' : 's were'} skipped (over 10 MB or unreadable).`}
                {unmatched > 0 && ` ${unmatched.toLocaleString()} didn’t match any product.`}
                {review.matches.length === 0 && ' Every product they match already has that picture, or no names matched.'}
              </Typography>
              <MatchGroup
                title="Matched"
                hint="Same product or same name. Untick any that look wrong."
                matches={sure}
                ticked={ticked}
                revision={pictures.revision}
                onToggle={toggle}
                onSetAll={setAll}
              />
              <MatchGroup
                title="Possible matches"
                hint="Similar names, or found online under a different name. Tick the ones that are right."
                matches={possible}
                ticked={ticked}
                revision={pictures.revision}
                onToggle={toggle}
                onSetAll={setAll}
              />
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button color="inherit" onClick={() => setReview(null)}>
            Cancel
          </Button>
          <Button variant="contained" disabled={ticked.size === 0} onClick={apply}>
            Use pictures for {ticked.size.toLocaleString()} product{ticked.size === 1 ? '' : 's'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmRemove} onClose={() => !busy && setConfirmRemove(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Remove all product pictures?</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary">
            Every product goes back to its category icon, and the copied picture files are deleted from this computer. Your products themselves
            don’t change. You can import the folder again later.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button color="inherit" disabled={busy} onClick={() => setConfirmRemove(false)}>
            Cancel
          </Button>
          <Button color="error" variant="contained" disabled={busy} onClick={removeAll}>
            Remove pictures
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default ProductPicturesSettings;
