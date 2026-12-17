// Images from bundle assets only (deterministic, no network): the parity5 images screen
// (tests/e2e/parity5/screens/Images.tsrx) as an app, plus text over a background image and a lazy
// image below the first screen. tests/e2e/flicker checks that hydration changes no pixel.
import tileUrl from './images/tile.png';

const DOT = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3Ccircle cx=%2212%22 cy=%228%22 r=%226%22 fill=%22%23ffffff%22/%3E%3C/svg%3E';

export function App() @{
  <>
    <style>
      .page { display: flex; flex-direction: column; padding: 16px; }
      .img-demo { gap: 8px; }
      .bg-text { margin: 0; padding: 8px; color: #fff; font-weight: 700; background: #263238 url(./images/tile.png) 0 0 / 8px; }
      .spacer { height: 1600px; background-color: #eceff1; }
      .img-row { display: flex; gap: 6px; align-items: flex-start; flex-wrap: wrap; }
      .fit { width: 64px; height: 64px; background-color: #e0e0e0; }
      .contain { object-fit: contain; }
      .cover { object-fit: cover; }
      .none { object-fit: none; }
      .scale-down { object-fit: scale-down; }
      .pos-a { object-position: right bottom; }
      .pos-b { object-position: 20% 80%; }
      .pos-c { object-position: left; }
      .round { width: 70px; height: 50px; object-fit: cover; border-radius: 16px; border: 3px solid #37474f; padding: 2px; background-color: #ffe082; }
      .fmt { width: 60px; }
      .img-narrow { width: 90px; background-color: #f3e5f5; }
      .fluid { max-width: 100%; height: auto; display: block; }
      .bg { width: 64px; height: 48px; border: 2px solid #455a64; border-radius: 8px; background-color: #fff3e0; }
      .bg-cover { background-image: url(./images/photo.png); background-size: cover; background-position: center; }
      .bg-contain { background: #e8eaf6 url(./images/photo.png) center / contain no-repeat; }
      .bg-tile { background-image: url(./images/tile.png); }
      .bg-x { background-image: url(./images/tile.png); background-repeat: repeat-x; background-position: 0 50%; }
      .bg-pos { background-image: url(./images/badge.svg); background-repeat: no-repeat; background-position: right 4px bottom 4px; background-size: 24px; }
    </style>
    <main class="page img-demo">
      <h2 class="demo-title">Images</h2>
      <div class="img-row">
        <img class="img-natural" src="./images/photo.png" alt="natural" />
        <img src="./images/photo.png" width="60" alt="width attribute" />
        <img src="./images/photo.png" width="90" height="30" alt="both attributes" />
      </div>
      <div class="img-row">
        <img class="fit contain" src="./images/photo.png" alt="contain" />
        <img class="fit cover" src="./images/photo.png" alt="cover" />
        <img class="fit none" src="./images/photo.png" alt="none" />
        <img class="fit scale-down" src="./images/photo.png" alt="scale-down" />
      </div>
      <div class="img-row">
        <img class="fit cover pos-a" src="./images/photo.png" alt="right bottom" />
        <img class="fit none pos-b" src="./images/photo.png" alt="20% 80%" />
        <img class="fit contain pos-c" src="./images/tall.gif" alt="left" />
        <img class="round" src="./images/photo.jpg" alt="rounded" />
      </div>
      <div class="img-row">
        <img class="fmt" src="./images/photo.jpg" alt="jpeg" />
        <img class="fmt" src="./images/photo.webp" alt="webp" />
        <img class="fmt" src="./images/tall.gif" alt="gif" />
        <img src="./images/badge.svg" alt="svg" />
        <img src={DOT} alt="data url" />
        <img src={tileUrl} width="32" alt="imported" />
      </div>
      <div class="img-narrow">
        <img class="fluid" src="./images/photo.png" width="120" height="80" alt="fluid" />
      </div>
      <div class="img-row">
        <div class="bg bg-cover"></div>
        <div class="bg bg-contain"></div>
        <div class="bg bg-tile"></div>
        <div class="bg bg-x"></div>
        <div class="bg bg-pos"></div>
      </div>
      <p class="bg-text">Text over a background image</p>
      <div class="spacer"></div>
      <img class="lazy" src="./images/photo.jpg" width="120" height="80" loading="lazy" alt="lazy" />
    </main>
  </>
}
