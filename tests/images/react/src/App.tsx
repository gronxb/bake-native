import photoPng from './images/photo.png';
import photoJpg from './images/photo.jpg';
import photoWebp from './images/photo.webp';
import tallGif from './images/tall.gif';
import badgeSvg from './images/badge.svg';
import tileUrl from './images/tile.png';
import './styles.css';

// The React version of tests/images (src/App.tsrx): images from bundle assets only
// (deterministic, no network), plus text over a background image and a lazy image below the first
// screen. src/images is a copy of the Octane app's (bake build copies assets from inside the
// project only), imported: a React screen names its assets by import.
const DOT =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3Ccircle cx=%2212%22 cy=%228%22 r=%226%22 fill=%22%23ffffff%22/%3E%3C/svg%3E';
const APNG_DOT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAIAAAACAAAAAAAAAAAAHgD6AAAvl+T/AAAABFJREFUeJxjYOis/o8XjwwFAAoGgMEdrIHGAAAAGmZjVEwAAAABAAAACAAAAAgAAAAAAAAAAAB4A+gAACUseSgAAAAWZmRBVAAAAAJ4nGNQTX79Hx9mGBkKAFT4nIFoF0d+AAAAAElFTkSuQmCC';

export default function App() {
  return (
    <main className="page img-demo">
      <h2 className="demo-title">Images</h2>
      <div className="img-row">
        <img className="img-natural" src={photoPng} alt="natural" />
        <img src={photoPng} width="60" alt="width attribute" />
        <img src={photoPng} width="90" height="30" alt="both attributes" />
      </div>
      <div className="img-row">
        <img className="fit contain" src={photoPng} alt="contain" />
        <img className="fit cover" src={photoPng} alt="cover" />
        <img className="fit none" src={photoPng} alt="none" />
        <img className="fit scale-down" src={photoPng} alt="scale-down" />
      </div>
      <div className="img-row">
        <img className="fit cover pos-a" src={photoPng} alt="right bottom" />
        <img className="fit none pos-b" src={photoPng} alt="20% 80%" />
        <img className="fit contain pos-c" src={tallGif} alt="left" />
        <img className="round" src={photoJpg} alt="rounded" />
      </div>
      <div className="img-row">
        <img className="fmt" src={photoJpg} alt="jpeg" />
        <img className="fmt" src={photoWebp} alt="webp" />
        <img className="fmt" src={tallGif} alt="gif" />
        <img src={badgeSvg} alt="svg" />
        <img src={DOT} alt="data url" />
        <img src={tileUrl} width="32" alt="imported" />
      </div>
      <div className="img-narrow">
        <img className="fluid" src={photoPng} width="120" height="80" alt="fluid" />
      </div>
      <div className="img-row">
        <div className="bg bg-cover"></div>
        <div className="bg bg-contain"></div>
        <div className="bg bg-tile"></div>
        <div className="bg bg-x"></div>
        <div className="bg bg-pos"></div>
      </div>
      <p className="bg-text">Text over a background image</p>
      <div className="scroll-strip" data-testid="scroll-media-strip">
        <img src={DOT} width="48" height="32" alt="scroll svg" />
        <img src={APNG_DOT} width="32" height="32" alt="animated apng" />
        <div className="scroll-pad" />
      </div>
      <p className="inline-media-line">
        <span>InlineStart</span>
        <span className="inline-flex-icon">
          <img src={DOT} width="24" height="16" alt="inline flex icon" />
        </span>
        <span className="inline-block-icon">
          <img src={DOT} width="24" height="16" alt="inline block icon" />
        </span>
        <span>InlineEnd</span>
      </p>
      <div className="inline-media-box">
        <div className="inline-media-hdr">Inline badge</div>
        <span className="inline-flex-badge" data-testid="inline-flex-badge">
          <img src={DOT} width="16" height="16" alt="badge icon" />
          <span>Chip</span>
        </span>
      </div>
      <div className="svg-fill-stage" data-testid="svg-fill-stage">
        <svg className="svg-fill-class" data-testid="svg-fill-class" width="36" height="36" viewBox="0 0 36 36">
          <rect width="36" height="36" />
        </svg>
        <svg data-testid="svg-fill-var-attr" width="36" height="36" viewBox="0 0 36 36" fill="var(--svg-brand-green)">
          <rect width="36" height="36" />
        </svg>
        <svg data-testid="svg-fill-var-child" width="36" height="36" viewBox="0 0 36 36">
          <path className="svg-fill-child-var" fill="#000000" d="M0 0h36v36H0z" />
        </svg>
      </div>
      <p className="svg-fill-sentinel" data-testid="svg-fill-sentinel">
        SVG fill swatches
      </p>
      <div className="spacer"></div>
      <img className="lazy" src={photoJpg} width="120" height="80" loading="lazy" alt="lazy" />
    </main>
  );
}
