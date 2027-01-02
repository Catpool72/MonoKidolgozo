// ============================================================================
// GuidedMonoProcessing.js - kérdezve vezetett kidolgozás bármilyen mono képhez
//
// Minden lépésnél két-három változatot számol ki, egymás mellett mutatja őket,
// megjelöli, melyiket javasolja és miért, majd a választásoddal megy tovább.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb, BlurXTerminator, NoiseXTerminator,
// StarXTerminator. Bemenet: egy lineáris (még nem nyújtott) mono kép.
// Az eredeti képhez nem nyúl, végig másolaton dolgozik.
//
// A képet kizárólag PixInsight-folyamatok módosítják, mindig a teljes képen.
// Nincs benne pixelpótlás, retusálás vagy saját képlettel végzett keverés.
// PixelMath csak a csillagoknál van: kivonás a leválasztáskor és szokásos
// "screen" összeadás a visszatételkor.
//
// Leírás, új változatok, hibajelzés: https://github.com/Catpool72/MonoKidolgozo
// ============================================================================

#engine v8

#feature-id    GuidedMonoProcessing : Utilities > Guided Processing > Guided Mono Processing
#feature-info  Guided step-by-step processing of a linear mono image with side-by-side variants (user interface in Hungarian and English).

var HK_TITLE   = "Guided Mono Processing";
var HK_VERSION = "1.24";

// ---------------------------------------------------------------------------
// NYELV / LANGUAGE
// ---------------------------------------------------------------------------

var HK_LANG_KEY = "GuidedMonoProcessing/language";
var hkLang = "hu";
var hkLangChosen = false;   // választott-e már nyelvet a felhasználó

function hkLoadLanguage()
{
   try
   {
      let v = String( Settings.read( HK_LANG_KEY, DataType.String ) );
      if ( v == "hu" || v == "en" )
      {
         hkLang = v;
         hkLangChosen = true;
      }
   }
   catch ( e )
   {
      // Nincs mentett beállítás: marad a magyar.
   }
}

function hkSetLanguage( lang )
{
   hkLang = lang;
   hkLangChosen = true;
   try
   {
      Settings.write( HK_LANG_KEY, DataType.String, lang );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A nyelvet nem sikerült megjegyezni: ", "Could not save the language setting: " ) + e );
   }
}

// Kétnyelvű szöveg: mindig az éppen beállított nyelven íródik ki, ezért a nyelv
// a változatok újraszámolása nélkül átkapcsolható. %1, %2 = behelyettesített érték.
class HKText
{
   constructor( hu, en, args )
   {
      this.hu = hu;
      this.en = en;
      this.args = args;
   }

   toString()
   {
      return this[hkLang].replace( /%(\d)/g, ( m, n ) => String( this.args[n - 1] ) );
   }
}

function L( hu, en, ...args )
{
   return new HKText( hu, en, args );
}

// ---------------------------------------------------------------------------
// BEÁLLÍTÁSOK - ezeket nyugodtan átírhatod
// ---------------------------------------------------------------------------

var HK = {
   // A lassú lépések (BlurX, NoiseX) változatai ekkora kivágaton készülnek,
   // utána csak a kiválasztott fut le a teljes képen.
   probaSzelesseg: 1200,
   probaMagassag:  900,

   blurx: [
      { nev: L( "Csak csillagjavítás", "Star correction only" ), correct_only: true,  stars: 0.00, nonstellar: 0.00 },
      { nev: L( "Mérsékelt élesítés", "Moderate sharpening" ),  correct_only: false, stars: 0.45, nonstellar: 0.60 },
      { nev: L( "Erős élesítés", "Strong sharpening" ),       correct_only: false, stars: 0.60, nonstellar: 0.90 }
   ],
   noisex:   [ 0.50, 0.70, 0.85 ],   // zajszűrés a lineáris, csillagtalan képen
   // Nyújtás: [ a háttér (medián) célszintje, a legfényesebb 1% határának célszintje ]
   nyujtas:  [ [ 0.14, 0.46 ], [ 0.17, 0.55 ], [ 0.21, 0.63 ] ],
   // Fényes részek görbével: [ bemenet, kimenet ] pontok, enyhe és erős változat
   csucs: [
      [ [ 0, 0 ], [ 0.45, 0.45 ], [ 0.62, 0.60 ], [ 0.78, 0.71 ], [ 0.90, 0.79 ], [ 0.97, 0.87 ], [ 1, 0.96 ] ],
      [ [ 0, 0 ], [ 0.40, 0.40 ], [ 0.58, 0.55 ], [ 0.75, 0.65 ], [ 0.88, 0.71 ], [ 0.96, 0.79 ], [ 1, 0.92 ] ]
   ],
   hdr:      [ 8, 6 ],               // HDRMultiscaleTransform rétegszám
   por:      [ 0.50, 1.00 ],         // porfelhők kiemelése: 1 = teljes, 0,5 = fele annyi
   lhe:      [ 0.25, 0.50 ],         // LocalHistogramEqualization mértéke
   vegsoZaj: [ 0.10, 0.35, 0.70 ],   // zajszűrés a nyújtott képen
   hatterpont: {                     // a háttér mintapontjainak keresése
      csillag: 4.5,                  // ekkora csúcstól csillag van a foltban (a folt szórásának többszöröse)
      felso:   0.05,                 // a sima felület fölötti pontok súlya; kis érték: az alsó burkolót követi
      hatar:   { auto: 2.5, galaxis: 3, halmaz: 3, kod: 2.5, kitolt: 2 },   // ennyivel lehet egy háttérpont a felület fölött
      also:    -2.5,                 // ennél sötétebb folt porsáv lehet
      sarok:   25,                   // ennél fényesebb sarokban köd van
      mag:     8,                    // ennél fényesebb mezők alkotják a galaxist
      kar:     2,                    // a galaxis méretének ennyiszerese marad ki körülötte, hogy a külső karokra ne kerüljön pont
      gyuru:   0.3,                  // eddig tart a csillaghalmaz derengése (a háttér szórásának többszöröse)
      szel:    6,                    // ennél fényesebb szélső szakaszban köd van
      eleg:    45,                   // ennél kevesebb talált foltnál engedékenyebb
      blokk:   7,                    // ennyi részre osztja a képet, részenként legfeljebb egy pont
      surubb:  10,                   // ugyanez kis célpontnál, ahol szinte az egész kép háttér
      legalabb: 8                    // ennyi pont kell a DBE-hez
   },
   halofeny: { racs: [ 48, 32 ], kuszob: 0.10, legalabb: 8, legfeljebb: 0.5, jel: 0.02, marad: 0.85, eros: 0.06 },   // a célpont körüli halvány fény: mérőrács, ennyivel fényesebb a célpont a háttérnél, legkevesebb és legnagyobb terület, legkisebb mérhető jel, ennyi maradjon meg belőle, e fölötti ingadozás már erős átmenet
   dbe:      { fok: 2.5, simitas: 0.25, kicsi: 0.05, szin: 1.5, tures: [ 1.3, 0.012 ] },   // fok: hol áll a kíméletességi sorrendben; simítás ködnél és kis célpontnál; a színeltérés súlya; ennyivel lehet rosszabb a legjobbnál egy kíméletesebb változat
   sarok:    0.03,                   // ekkora különbség a sarkok közt már háttérátmenet
   sotetresz: 0.02,                  // ennyi majdnem fekete rész alatt van hely az erősebb kontrasztnak
   zajhatar: 0.003,                  // utolsó zajszűrés: efölött a közepes a javaslat
   csillag:  [ 10, 5, 2.5 ]          // nagyobb szám = visszafogottabb csillagok
};

// ---------------------------------------------------------------------------
// ABLAKOK
// ---------------------------------------------------------------------------

var hkWindows = [];   // a script saját, rejtett ablakai

function hkExecute( P, win )
{
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   let ok, start = Date.now();
   try
   {
      ok = P.executeOn( win.mainView, false );
   }
   finally
   {
      win.mainView.endProcess();
      hkTime.run += Date.now() - start;
   }
   if ( ok === false )
      throw new Error( L( "Egy PixInsight-folyamat nem futott le. A részletek a konzolon olvashatók.", "A PixInsight process did not complete. See the console for details." ) );
}

function hkSet( P, values )
{
   // Csak azt állítja be, amit a telepített verzió ismer.
   for ( let key in values )
      if ( P[key] !== undefined )
         P[key] = values[key];
      else
         console.warningln( "** " + L( "Ismeretlen paraméter, kihagyva: %1", "Unknown parameter, skipped: %1", key ) );
   return P;
}

// Az új BlurXTerminator-példány bekapcsolt Hold/bolygó móddal is indulhat, és az
// felülírja a csillag- és PSF-beállításokat. Mélyég-képnél ezt mindig kikapcsoljuk.
// A paraméter nevét magából a folyamatból olvassuk ki, mert verziónként eltérhet.
function hkPlanetaryKeys( P )
{
   let keys = {};
   let note = k => {
      if ( /lunar|planet/i.test( k ) && P[k] !== undefined && typeof P[k] != "function" )
         keys[k] = true;
   };
   for ( let k in P )
      note( k );
   for ( let o = P; o && o !== Object.prototype; o = Object.getPrototypeOf( o ) )
      Object.getOwnPropertyNames( o ).forEach( k => { if ( /lunar|planet/i.test( k ) ) note( k ); } );
   let source = hkSource( P );
   for ( let m of source.matchAll( /\.\s*(\w*(?:lunar|planet)\w*)\s*=/gi ) )
      note( m[1] );
   return Object.keys( keys );
}

function hkSource( P )
{
   try
   {
      return String( P.toSource() );
   }
   catch ( e )
   {
      return "";
   }
}

function hkBlurX( b )
{
   let P = new BlurXTerminator;
   let keys = hkPlanetaryKeys( P );
   for ( let k of keys )
      P[k] = false;   // először ezt, mert letilthatja a többi beállítást
   for ( let k of [ "correct_first", "nonstellar_then_stellar", "lum_only" ] )
      if ( P[k] !== undefined )
         P[k] = false;
   hkSet( P, {
      correct_only: b.correct_only,
      sharpen_stars: b.stars,
      adjust_star_halos: 0,
      auto_nonstellar_psf: true,
      sharpen_nonstellar: b.nonstellar
   } );
   for ( let k of keys )
      if ( P[k] )
         throw new Error( L( "A BlurXTerminator Hold/bolygó módját nem sikerült kikapcsolni.", "Could not turn off the Lunar/Planetary mode of BlurXTerminator." ) );
   if ( P.auto_nonstellar_psf === false )
      throw new Error( L( "A BlurXTerminator automatikus PSF beállítását nem sikerült bekapcsolni.", "Could not turn on the Automatic PSF option of BlurXTerminator." ) );
   console.writeln( "  " + ( keys.length ? L( "Hold/bolygó mód: kikapcsolva (%1)", "Lunar/Planetary mode: off (%1)", keys.join( ", " ) )
                                         : L( "Hold/bolygó mód: nem találtam ilyen paramétert", "Lunar/Planetary mode: no such parameter found" ) ) );
   if ( keys.length == 0 && P.ml_version !== undefined )
   {
      // Az új RC Astro csomagban van ilyen mód: inkább álljunk meg, mint hogy
      // észrevétlenül Hold-beállítással fusson.
      console.warningln( String( L( "** A BlurXTerminator paraméterei:", "** BlurXTerminator parameters:" ) ) );
      console.writeln( hkSource( P ) );
      throw new Error( L( "Nem találom a BlurXTerminator Hold/bolygó módjának kapcsolóját. A paraméterlista a konzolon van, azt küldd el.", "Cannot find the switch for the Lunar/Planetary mode of BlurXTerminator. The parameter list is on the console; please report it." ) );
   }
   return P;
}

// Az asztrometriai megoldás másolása nagyon lassú lehet, ezért a munkapéldányok nem kapják meg.
// A FITS-kulcsszavakat sem: a visszaírásuk a végén lefagyaszthatja a PixInsightot.
function hkClone( src, id )
{
   let start = Date.now(), img = src.mainView.image;
   let win = new ImageWindow( img.width, img.height, 1, 32, true, false, id );
   hkWindows.push( win );
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   win.mainView.image.assign( img );
   win.mainView.endProcess();
   hkTime.copy += Date.now() - start;
   return win;
}

function hkClose( win )
{
   if ( !win )
      return;
   let i = hkWindows.indexOf( win );
   if ( i < 0 )
      return;   // nem a miénk, vagy már be van zárva
   hkWindows.splice( i, 1 );
   win.forceClose();
}

function hkCrop( win, left, top, right, bottom )
{
   let P = new Crop;
   P.leftMargin = -left;
   P.topMargin = -top;
   P.rightMargin = -right;
   P.bottomMargin = -bottom;
   P.mode = Crop.AbsolutePixels;
   P.noGUIMessages = true;
   hkExecute( P, win );
}

function hkPixelMath( win, expression )
{
   let P = new PixelMath;
   P.expression = expression;
   P.useSingleExpression = true;
   P.createNewImage = false;
   P.rescale = false;
   P.truncate = true;
   P.truncateLower = 0;
   P.truncateUpper = 1;
   hkExecute( P, win );
}

// ---------------------------------------------------------------------------
// MÉRÉS - ebből születnek a javaslatok
// ---------------------------------------------------------------------------

function hkQuantile( sorted, q )
{
   if ( sorted.length == 0 )
      return 0;
   return sorted[ Math.min( sorted.length - 1, Math.max( 0, Math.floor( q*sorted.length ) ) ) ];
}

function hkSort( a )
{
   return a.sort( ( x, y ) => x - y );
}

// Mire megy el az idő (ezredmásodperc)?
var hkTime = { run: 0, measure: 0, copy: 0 };

// A képpontonkénti image.sample hívás lassú, ezért soronként olvas, és az utolsó sorokat megjegyzi.
// Ha ez az adott képnél nem megy, marad az eredeti kép.
function hkReader( image )
{
   if ( image.hkRows || image.getSamples === undefined )
      return image;
   let W = image.width, C = image.numberOfChannels, rows = [], order = [];
   let read = ( y, k ) => {
      let row = new Float32Array( W );
      image.getSamples( row, new Rect( 0, y, W, y + 1 ), k );
      return row;
   };
   try
   {
      let y = image.height >> 1, row = read( y, 0 );
      for ( let i = 1; i < 6; ++i )
      {
         let x = Math.floor( W*i/6 );
         if ( !( Math.abs( row[x] - image.sample( x, y, 0 ) ) < 1.0e-6 ) )
            return image;
      }
   }
   catch ( e )
   {
      return image;
   }
   return { hkRows: true, width: W, height: image.height, numberOfChannels: C,
            sample: ( x, y, k ) => {
               let key = y*C + k, row = rows[key];
               if ( row === undefined )
               {
                  row = rows[key] = read( y, k );
                  order.push( key );
                  if ( order.length > 256 )
                     delete rows[order.shift()];
               }
               return row[x];
            } };
}

function hkMeasure( image )
{
   let start = Date.now();
   try
   {
      return hkMeasureImage( hkReader( image ) );
   }
   finally
   {
      hkTime.measure += Date.now() - start;
   }
}

function hkMeasureImage( image )
{
   let C = image.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ];
   let W = image.width, H = image.height;
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) );
   let N = 8;   // 8x8 mezős rács
   let cells = [];
   for ( let i = 0; i < N*N; ++i )
      cells.push( [] );
   let all = [], pairs = [], ch = C.map( () => [] ), G = 16, tiles = [], zeros = 0;
   for ( let i = 0; i < G*G; ++i )
      tiles.push( C.map( () => [] ) );
   let mean = ( x, y ) => C.reduce( ( s, k ) => s + image.sample( x, y, k ), 0 )/C.length;
   for ( let y = Math.floor( step/2 ); y < H; y += step )
      for ( let x = Math.floor( step/2 ); x < W - 4; x += step )
      {
         let c = C.map( k => image.sample( x, y, k ) );
         if ( Math.min.apply( null, c ) <= 0 )
            ++zeros;
         let v = c.reduce( ( s, q ) => s + q, 0 )/C.length;
         let d = Math.abs( v - mean( x + 4, y ) );
         for ( let k of C )
            ch[k].push( c[k] );
         let tile = tiles[ Math.floor( y*G/H )*G + Math.floor( x*G/W ) ];
         for ( let k of C )
            tile[k].push( c[k] );
         all.push( v );
         pairs.push( [ v, d ] );
         cells[ Math.floor( y*N/H )*N + Math.floor( x*N/W ) ].push( v );
      }
   hkSort( all );
   let med = hkQuantile( all, 0.5 );
   // Zaj: szomszédos pixelek eltérése a kép sötétebbik felében.
   let dark = hkSort( pairs.filter( p => p[0] <= med ).map( p => p[1] ) );
   let noise = Math.max( 1.0e-9, 1.4826*hkQuantile( dark, 0.5 )/Math.SQRT2 );
   let channels = ch.map( c => hkQuantile( hkSort( c ), 0.5 ) );
   // Mezőnkénti mediánok, így a zaj nem számít színnek.
   let grids = C.map( k => tiles.map( t => hkQuantile( hkSort( t[k] ), 0.5 ) ) );
   let part = test => C.length == 1 ? 0 : tiles.filter( ( t, i ) => test( i ) ).length/tiles.length;
   // Zöldes mezők aránya semleges háttérhez képest.
   let green = part( i => {
      let v = C.map( k => grids[k][i] - channels[k] );
      return v[1] - Math.max( v[0], v[2] ) > 0.5*noise;
   } );
   // Lilás vagy tiszta kék mezők aránya: a zöld elmarad a vörös és a kék átlagától.
   let magenta = part( i => ( grids[0][i] + grids[2][i] )/2 - grids[1][i] > 0.03 );
   return {
      med: med,
      mad: 1.4826*hkQuantile( hkSort( all.map( v => Math.abs( v - med ) ) ), 0.5 ),
      channels: channels,
      green: green,
      magenta: magenta,
      grids: grids,
      p001: hkQuantile( all, 0.001 ),
      p99: hkQuantile( all, 0.99 ),
      p05: hkQuantile( all, 0.05 ),
      p95: hkQuantile( all, 0.95 ),
      p995: hkQuantile( all, 0.995 ),
      noise: noise,
      zero: zeros/pairs.length,
      grid: cells.map( c => hkQuantile( hkSort( c ), 0.5 ) ),
      N: N
   };
}

// Mennyire írja le egy ferde sík a háttér egyenetlenségét?
function hkGradient( M )
{
   let N = M.N, n = N*N, mean = 0;
   for ( let v of M.grid )
      mean += v/n;
   let sx = 0, sy = 0, sxx = 0, tot = 0, c = ( N - 1 )/2;
   for ( let i = 0; i < n; ++i )
   {
      let x = i % N - c, y = Math.floor( i/N ) - c, v = M.grid[i] - mean;
      sx += x*v;
      sy += y*v;
      sxx += x*x;
      tot += v*v;
   }
   let a = sx/sxx, b = sy/sxx;
   return {
      r2: ( tot > 0 ) ? ( a*a + b*b )*sxx/tot : 0,
      amplitude: ( Math.abs( a ) + Math.abs( b ) )*( N - 1 )/M.noise
   };
}

function hkBrightestCell( M )
{
   // A legszélső mezők kimaradnak.
   let best = -1, bx = 3, by = 3;
   for ( let y = 1; y < M.N - 1; ++y )
      for ( let x = 1; x < M.N - 1; ++x )
         if ( M.grid[ y*M.N + x ] > best )
         {
            best = M.grid[ y*M.N + x ];
            bx = x;
            by = y;
         }
   return { x: ( bx + 0.5 )/M.N, y: ( by + 0.5 )/M.N };
}

// Fekete sáv szélessége a kép szélén (illesztés, dither nyoma), százalékban.
function hkBlackBorder( image )
{
   let W = image.width, H = image.height;
   let worst = 0;
   let test = ( at, length, size ) => {
      let limit = Math.floor( size*0.05 );
      let last = -1;
      for ( let d = 0; d < limit; ++d )
      {
         let zeros = 0, n = 0;
         for ( let t = 0; t < length; t += Math.max( 1, Math.floor( length/200 ) ) )
         {
            ++n;
            if ( at( t, d ) <= 0 )
               ++zeros;
         }
         if ( zeros > 0.02*n )
            last = d;
      }
      worst = Math.max( worst, 100*( last + 1 )/size );
   };
   test( ( t, d ) => image.sample( d, t, 0 ),         H, W );
   test( ( t, d ) => image.sample( W - 1 - d, t, 0 ), H, W );
   test( ( t, d ) => image.sample( t, d, 0 ),         W, H );
   test( ( t, d ) => image.sample( t, H - 1 - d, 0 ), W, H );
   return worst;
}

// ---------------------------------------------------------------------------
// HÁTTÉRPONTOK
// ---------------------------------------------------------------------------

// Mi van a képen? Az indító ablakban adható meg; "auto": a script dönti el a mérésekből.
var HK_TARGETS = [
   { id: "auto",    nev: L( "Nem adom meg, döntsön a script", "Not specified, let the script decide" ) },
   { id: "galaxis", nev: L( "Galaxis vagy más kis célpont", "Galaxy or another small target" ) },
   { id: "halmaz",  nev: L( "Csillaghalmaz", "Star cluster" ) },
   { id: "kod",     nev: L( "Köd, körülötte sötét háttérrel", "Nebula with dark background around it" ) },
   { id: "kitolt",  nev: L( "Köd vagy por, amely kitölti a képet", "Nebula or dust that fills the frame" ) }
];
var hkTarget = "auto";

// A háttér mintapontjai a kép arányában, és a kép mérete, amelyhez tartoznak. null: nincsenek.
// pont: ezekre illeszkedik a DBE; proba: csak az ellenőrzéshez, a DBE ezeket nem látja.
var hkPoints = null;

function hkTargetName( id )
{
   return HK_TARGETS[Math.max( 0, HK_TARGETS.findIndex( t => t.id == id ) )].nev;
}

function hkPointRadius( W, H )
{
   return Math.min( 30, Math.max( 6, Math.round( Math.min( W, H )/110 ) ) );
}

// Egy mintafolt: csatornánkénti medián, fényesség, és hogy van-e benne csillag.
function hkPatch( image, x, y, R, fine )
{
   let C = image.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ], W = image.width, H = image.height, s = Math.max( 1, Math.floor( R/( fine ? 10 : 5 ) ) );
   let c = C.map( () => [] ), l = [];
   for ( let b = Math.max( 0, y - R ); b <= Math.min( H - 1, y + R ); b += s )
      for ( let a = Math.max( 0, x - R ); a <= Math.min( W - 1, x + R ); a += s )
      {
         let v = C.map( k => image.sample( a, b, k ) );
         C.forEach( k => c[k].push( v[k] ) );
         l.push( v.reduce( ( p, q ) => p + q, 0 )/C.length );
      }
   let med = hkQuantile( hkSort( l ), 0.5 ), mad = 1.4826*hkQuantile( hkSort( l.map( v => Math.abs( v - med ) ) ), 0.5 );
   return { c: c.map( q => hkQuantile( hkSort( q ), 0.5 ) ), feny: med, szoras: mad, csucs: hkQuantile( l, 0.96 ) - med };
}

// Súlyozott legkisebb négyzetek: a = a tényezők.
function hkFit( rows, values, weights )
{
   let n = rows[0].length, A = [];
   for ( let i = 0; i < n; ++i )
   {
      A.push( [] );
      for ( let j = 0; j <= n; ++j )
         A[i].push( 0 );
      A[i][i] = 1.0e-9;
   }
   rows.forEach( ( r, k ) => {
      for ( let i = 0; i < n; ++i )
      {
         for ( let j = 0; j < n; ++j )
            A[i][j] += weights[k]*r[i]*r[j];
         A[i][n] += weights[k]*r[i]*values[k];
      }
   } );
   for ( let i = 0; i < n; ++i )
   {
      let p = i;
      for ( let j = i + 1; j < n; ++j )
         if ( Math.abs( A[j][i] ) > Math.abs( A[p][i] ) )
            p = j;
      [ A[i], A[p] ] = [ A[p], A[i] ];
      for ( let j = 0; j < n; ++j )
         if ( j != i && A[i][i] != 0 )
         {
            let f = A[j][i]/A[i][i];
            for ( let k = i; k <= n; ++k )
               A[j][k] -= f*A[i][k];
         }
   }
   return A.map( ( r, i ) => r[i] != 0 ? r[n]/r[i] : 0 );
}

// Hol van valódi háttér? Sűrű rácson keres csillagmentes foltokat, majd sima felületet illeszt az aljukra:
// ami jóval fölötte van, az köd. A felület a sarkok felé meredeken is emelkedhet.
// Több csatornánál csak az a hely háttér, ahol egyiken sincs köd.
// A csillaghalmaz derengése sokkal messzebbre ér, mint ameddig szemmel látszik. Addig tágítja a kört, amíg a gyűrűben
// a fényesség már nem emelkedik ki a háttérből. Nagy, ködös halmaznál (például M45) nem nyúl a pontokhoz.
function hkClusterMargin( cells, W, H, size )
{
   let core = cells.filter( c => c.d > HK.hatterpont.mag );
   if ( core.length < 2 || core.length > 0.12*cells.length )
      return;
   while ( core.length )
   {
      let group = [ core.pop() ];
      for ( let k = 0; k < group.length; ++k )
         core = core.filter( c => Math.hypot( c.x - group[k].x, c.y - group[k].y ) > 1.6*size || !group.push( c ) );
      if ( group.length < 2 )
         continue;
      let x = group.reduce( ( a, c ) => a + c.x, 0 )/group.length, y = group.reduce( ( a, c ) => a + c.y, 0 )/group.length;
      let far = c => Math.hypot( c.x - x, c.y - y ), radius = Math.max( ...group.map( far ) ) + size, most = 0.25*Math.min( W, H );
      let level = list => hkQuantile( hkSort( list.map( c => c.d ) ), 0.5 ), outer = cells.filter( c => far( c ) >= most && far( c ) < 1.6*most );
      if ( outer.length < 10 )
         continue;
      // A felület a derengés egy részét is követi, ezért a távolabbi gyűrűhöz képest számít az emelkedés.
      for ( let rest = level( outer ); radius < most; radius += 0.5*size )
      {
         let ring = cells.filter( c => far( c ) >= radius && far( c ) < radius + 1.5*size );
         if ( ring.length > 5 && level( ring ) - rest < HK.hatterpont.gyuru )
            break;
      }
      for ( let c of cells )
         if ( far( c ) < Math.min( radius, most ) )
            c.d = c.e = Math.max( c.d, 1000 );
   }
}

function hkFindBackground( images, target )
{
   images = images.map( hkReader );
   let W = images[0].width, H = images[0].height, R = hkPointRadius( W, H ), nx = Math.round( 24*Math.sqrt( W/H ) ), ny = Math.round( 24*Math.sqrt( H/W ) );
   let edge = Math.ceil( 1.5*R ) + 2, cells = [];
   let limit = ( v, size ) => Math.round( Math.min( size - 1 - edge, Math.max( edge, v ) ) );
   for ( let b = 0; b < ny; ++b )
      for ( let a = 0; a < nx; ++a )
      {
         let best = null;
         for ( let [ u, v ] of [ [ 0.5, 0.5 ], [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ] ] )
         {
            let x = limit( ( a + u )*W/nx, W ), y = limit( ( b + v )*H/ny, H ), p = images.map( q => hkPatch( q, x, y, R ) );
            let clean = Math.max( ...p.map( q => q.csucs/Math.max( q.szoras, 1.0e-9 ) ) );
            if ( clean < HK.hatterpont.csillag && ( !best || clean < best.clean ) )
               best = { x: x, y: y, a: a, b: b, clean: clean, w: p.map( q => q.feny ), v: 0, d: -1.0e9, e: -1.0e9, low: 1.0e9 };
         }
         if ( best )
            cells.push( best );
      }
   if ( cells.length < 20 )
      return { pont: [], proba: [], w: W, h: H };
   let rows = cells.map( c => {
      let x = 2*c.x/W - 1, y = 2*c.y/H - 1, r = ( x*x + y*y )/2;
      return [ 1, x, y, x*x, x*y, y*y, r*r*r, r*r*r*r*r*r ];
   } );
   let small = target == "galaxis" || target == "halmaz", high = HK.hatterpont.hatar[target] || HK.hatterpont.hatar.auto;
   for ( let n = 0; n < images.length; ++n )
   {
      let values = cells.map( c => c.w[n] ), weights = values.map( () => 1 ), rest = null, spread = 0;
      for ( let k = 0; k < 60; ++k )
      {
         let f = hkFit( rows, values, weights );
         rest = rows.map( ( r, i ) => values[i] - r.reduce( ( s, q, j ) => s + q*f[j], 0 ) );
         // Ködnél az alsó burkolót keresi: a felület alatti pontok súlya sokkal nagyobb. Kis célpontnál szinte az egész kép
         // háttér, ezért a felület középen megy, és a célpont körüli derengést is átmenetnek veszi; csak a célpont lóg ki.
         let low = hkSort( rest.filter( d => small || d < 0 ).map( Math.abs ) );
         spread = Math.max( 1.0e-9, 1.4826*hkQuantile( low, 0.5 ) );
         weights = rest.map( d => small ? 1/( 1 + d*d/( 4*spread*spread ) ) : d > 0 ? HK.hatterpont.felso/( 1 + d/spread ) : 1 );
      }
      // d: eltérés a felülettől a háttér saját szórásában; e: ugyanez, de a nagyon sima háttér nem teszi túl szigorúvá.
      let order = hkSort( values.slice() ), floor = Math.max( spread, 0.05*( hkQuantile( order, 0.95 ) - hkQuantile( order, 0.05 ) ) );
      cells.forEach( ( c, i ) => {
         // Több csatornánál a ködösebb számít; low: a sötét porsávokhoz a legsötétebb.
         c.d = Math.max( c.d, rest[i]/spread );
         c.e = Math.max( c.e, rest[i]/floor );
         c.low = Math.min( c.low, rest[i]/spread );
         c.v += values[i]/spread;
      } );
   }
   // A kis célpont körül is hagy helyet, hogy a halvány külső részekre ne kerüljön pont.
   if ( target == "halmaz" )
      hkClusterMargin( cells, W, H, W/nx );
   if ( target == "galaxis" )
   {
      let core = cells.filter( c => c.d > HK.hatterpont.mag );
      // Összefüggő fényes csoportok: a nagyobb galaxis körül szélesebb sáv marad ki, mert a külső karjai is messzebb érnek.
      while ( core.length )
      {
         let group = [ core.pop() ];
         for ( let k = 0; k < group.length; ++k )
            core = core.filter( c => Math.hypot( c.x - group[k].x, c.y - group[k].y ) > 1.6*W/nx || !group.push( c ) );
         let size = Math.sqrt( group.length/Math.PI )*W/nx;
         let margin = Math.max( 2.2*W/nx, Math.min( HK.hatterpont.kar*size, 0.16*Math.min( W, H ) ) );
         if ( group.length > 1 )
            for ( let c of cells )
               if ( group.some( p => Math.hypot( p.x - c.x, p.y - c.y ) < margin ) )
                  c.d = c.e = Math.max( c.d, 1000 );
      }
   }
   // Ha kevés a pont, kicsit engedékenyebb. A felület alatti sötét foltok porsávok lehetnek, azok sem kellenek.
   // Kis célpontnál a sötét folt nem porsáv, hanem a háttér hibája (például a flaté), ezért oda is kell pont.
   let bottom = small ? -1000 : HK.hatterpont.also, pass = limit => cells.filter( c => c.d < limit && c.low > bottom ), good = pass( high );
   // Több csatornánál ritkább az a hely, ahol mindegyik sötét, ezért ott tovább enged.
   for ( let k = 0; k < ( images.length > 1 ? 7 : 4 ) && good.length < HK.hatterpont.eleg; ++k )
   {
      if ( images.length > 1 )
         bottom *= 1.15;
      good = pass( high *= 1.25 );
   }
   // Blokkonként egy pont a DBE-nek: a középső, nem a legsötétebb, mert az porsáv is lehet. A többi ellenőriz.
   let B = small ? HK.hatterpont.surubb : HK.hatterpont.blokk, blocks = {}, fit = [], test = [];
   for ( let c of good )
   {
      let key = Math.floor( c.a*B/nx ) + ":" + Math.floor( c.b*B/ny );
      ( blocks[key] = blocks[key] || [] ).push( c );
   }
   let far = ( list, c, d ) => list.every( p => Math.hypot( p.x - c.x, p.y - c.y ) > d ), gap = 0.5*Math.min( W, H )/B;
   // A sarkok mindig kellenek, mert pontok nélkül a modell ott csak találgat. Csak a nagyon fényes sarok marad ki: abban köd van.
   for ( let [ u, v ] of [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ] )
   {
      let near = cells.filter( c => Math.abs( c.x/W - u ) < 0.10 && Math.abs( c.y/H - v ) < 0.10 && c.e < HK.hatterpont.sarok ).sort( ( p, r ) => p.v - r.v );
      for ( let c of near )
         if ( fit.length < 8 && far( fit, c, 0.05*Math.min( W, H ) ) && fit.filter( p => Math.abs( p.x/W - u ) < 0.10 && Math.abs( p.y/H - v ) < 0.10 ).length < 2 )
            fit.push( c );
   }
   // A szélek mentén se maradjon nagy hézag: oldalanként három szakasz, mindegyikbe kerül egy pont, ha ott nincs fényes köd.
   for ( let side = 0; side < 4; ++side )
      for ( let k = 0; k < 3; ++k )
      {
         let inside = c => {
            let u = c.x/W, v = c.y/H, across = [ u, 1 - u, v, 1 - v ][side], along = side < 2 ? v : u;
            return across < 0.08 && along > 0.14 + 0.24*k && along <= 0.14 + 0.24*( k + 1 );
         };
         let near = cells.filter( c => inside( c ) && c.e < HK.hatterpont.szel && c.low > bottom ).sort( ( p, r ) => p.d - r.d );
         if ( near.length && !fit.some( inside ) )
            fit.push( near[Math.floor( ( near.length - 1 )/2 )] );
      }
   for ( let key in blocks )
   {
      let q = blocks[key].sort( ( p, r ) => p.d - r.d ), order = q.slice().sort( ( p, r ) => Math.abs( q.indexOf( p ) - ( q.length - 1 )/2 ) - Math.abs( q.indexOf( r ) - ( q.length - 1 )/2 ) );
      let mid = order.find( c => far( fit, c, gap ) );
      if ( mid )
         fit.push( mid );
      let other = order.find( c => far( fit, c, 0.3*gap ) && far( test, c, gap ) );
      if ( other )
         test.push( other );
   }
   // Kis célpontnál ne maradjon fedetlen terület: a legtávolabbi jó folt is kap pontot, amíg van nagy hézag.
   // Az ellenőrző pontokra ugyanez igaz, különben a hiba rejtve maradna.
   if ( small )
      for ( let list of [ fit, test ] )
         for ( let k = 0; k < 60; ++k )
         {
            let hole = null, size = 0;
            for ( let c of good )
            {
               if ( list === test && !far( fit, c, 1 ) )
                  continue;
               let d = list.reduce( ( m, p ) => Math.min( m, Math.hypot( p.x - c.x, p.y - c.y ) ), 1.0e9 );
               if ( d > size )
               {
                  size = d;
                  hole = c;
               }
            }
            if ( hole == null || size < ( list === fit ? 0.06 : 0.09 )*Math.min( W, H ) )
               break;
            list.push( hole );
         }
   let out = c => ( { x: c.x/W, y: c.y/H } );
   return { pont: fit.map( out ), proba: test.map( out ), w: W, h: H };
}

// A pontok csak ahhoz a képmérethez érvényesek, amelyen készültek.
function hkPointsFit( image )
{
   return hkPoints != null && hkPoints.w == image.width && hkPoints.h == image.height && hkPoints.pont.length >= HK.hatterpont.legalabb;
}

// Sűrűbben méri a foltot, mint a pontok keresése, hogy zajos képen se a zaj döntsön.
function hkPointValues( image, list, quick )
{
   let R = hkPointRadius( image.width, image.height );
   return list.map( p => hkPatch( image, Math.round( p.x*image.width ), Math.round( p.y*image.height ), R, !quick ).c );
}

// Mennyire egyenletes a háttér? Az ellenőrző pontokon mér, amelyeket a DBE nem látott.
// feny, szin: a pontok szórása a megjelenítés fényességében; a zöld-lila és a sárga-kék irány közül a rosszabb.
function hkPointSpread( image, M )
{
   let list = hkPoints.proba.length >= HK.hatterpont.legalabb ? hkPoints.proba : hkPoints.pont;
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   let back = image.numberOfChannels < 3 ? [ 0 ] : [ 0, 0, 0 ], mean = back.reduce( ( a, b ) => a + b, 0 )/back.length;
   let v = hkPointValues( hkReader( image ), list ).map( c => c.map( ( q, k ) => Math.mtf( m, Math.min( 1, Math.max( 0, ( q - back[k] + mean - c0 )/( 1 - c0 ) ) ) ) ) );
   let range = a => {
      hkSort( a );
      return hkQuantile( a, 0.95 ) - hkQuantile( a, 0.05 );
   };
   return { feny: range( v.map( c => c.reduce( ( a, b ) => a + b, 0 )/c.length ) ),
            szin: v[0].length < 3 ? 0 : Math.max( range( v.map( c => c[1] - ( c[0] + c[2] )/2 ) ), range( v.map( c => c[0] - c[2] ) )/2 ) };
}

// A képek, amelyeken a háttérpontokat keresi: mind, amelynek saját gradiens lépése van.
function hkPointImages( state )
{
   return [ state.win.mainView.image ];
}

// Ennek a lépésnek a képe, erre rajzolja a pontokat.
function hkPointWindow( state, step )
{
   return state.win;
}

// A háttér kivonása a mintapontok alapján (DynamicBackgroundExtraction).
function hkDBE( win )
{
   let image = win.mainView.image;
   if ( !hkPointsFit( image ) )
      throw new Error( L( "nincs elég háttérpont, legalább %1 kell", "there are not enough background points, at least %1 are needed", HK.hatterpont.legalabb ) );
   let W = image.width, H = image.height, R = hkPointRadius( W, H ), list = hkPoints.pont, v = hkPointValues( hkReader( image ), list );
   let three = c => [ c[0], 1, c.length < 3 ? 0 : c[1], c.length < 3 ? 0 : 1, c.length < 3 ? 0 : c[2], c.length < 3 ? 0 : 1 ];
   let P = new DynamicBackgroundExtraction;
   P.imageWidth = W;
   P.imageHeight = H;
   P.numberOfChannels = v[0].length;
   P.samples = list.map( ( p, i ) => [ Math.round( p.x*W ), Math.round( p.y*H ), R, 0, 4, 0 ].concat( three( v[i] ) ) );
   P.data = list.map( ( p, i ) => [ p.x, p.y ].concat( three( v[i] ) ) );
   P.defaultSampleRadius = R;
   P.derivativeOrder = 2;
   P.smoothing = hkTarget == "galaxis" || hkTarget == "halmaz" ? HK.dbe.kicsi : HK.dbe.simitas;   // kis célpontnál pontosabban követheti a hátteret
   P.ignoreWeights = false;
   P.targetCorrection = DynamicBackgroundExtraction.Subtract;
   P.normalize = true;
   P.discardModel = true;
   P.replaceTarget = true;
   hkExecute( P, win );
}

// Ha ehhez a képmérethez még nincs pont, megkeresi őket. Ha a felhasználó törölte mindet, az az ő döntése.
function hkEnsurePoints( state )
{
   let images = hkPointImages( state );
   if ( hkRecipe && hkRecipe.pontok )
      hkPoints = Object.assign( { w: images[0].width, h: images[0].height }, hkRecipe.pontok );
   if ( !hkPoints || hkPoints.w != images[0].width || hkPoints.h != images[0].height )
      hkPoints = hkFindBackground( images, hkTarget );
}

// Mennyi marad meg a célpont körüli halvány fényből az egyes változatokon? 1: mind, 0: semmi, negatív: sötét gyűrű lett belőle.
// A célpont az első (változatlan) képen a háttérnél jóval fényesebb, összefüggő rész. null: nincs ilyen.
function hkHaloKept( images )
{
   return hkHaloGrid( images, 1 ) || hkHaloGrid( images, 2 );
}

// fine: kis célpontnál ennyiszer finomabb a rács.
function hkHaloGrid( images, fine )
{
   let D = HK.halofeny, M = hkMeasure( images[0] ), c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   let X = fine*D.racs[0], Y = fine*D.racs[1], R = Math.max( 2, Math.floor( 0.4*images[0].width/X ) ), middle = a => hkQuantile( hkSort( a ), 0.5 );
   let grids = images.map( v => {
      let q = hkReader( v ), g = [];
      for ( let j = 0; j < Y; ++j )
         for ( let i = 0; i < X; ++i )
            g.push( Math.mtf( m, Math.min( 1, Math.max( 0, ( hkPatch( q, Math.floor( ( i + 0.5 )*q.width/X ), Math.floor( ( j + 0.5 )*q.height/Y ), R ).feny - c0 )/( 1 - c0 ) ) ) ) );
      return g;
   } );
   let back = middle( grids[0].slice() ), seen = new Set, core = [];
   for ( let s = 0; s < X*Y; ++s )
   {
      if ( seen.has( s ) || grids[0][s] < back + D.kuszob )
         continue;
      let part = [ s ];
      seen.add( s );
      for ( let n = 0; n < part.length; ++n )
         for ( let d of [ [ -1, 0 ], [ 1, 0 ], [ 0, -1 ], [ 0, 1 ] ] )
         {
            let i = part[n]%X + d[0], j = Math.floor( part[n]/X ) + d[1], t = j*X + i;
            if ( i >= 0 && i < X && j >= 0 && j < Y && !seen.has( t ) && grids[0][t] >= back + D.kuszob )
            {
               seen.add( t );
               part.push( t );
            }
         }
      if ( part.length > core.length )
         core = part;
   }
   if ( core.length < D.legalabb || core.length > D.legfeljebb*X*Y )
      return null;
   let near = [], far = [];
   for ( let t = 0; t < X*Y; ++t )
   {
      let d = Math.min( ...core.map( c => Math.max( Math.abs( c%X - t%X ), Math.abs( Math.floor( c/X ) - Math.floor( t/X ) ) ) ) );
      if ( d > 0 )
         ( d <= 2*fine ? near : d > 3*fine ? far : [] ).push( t );
   }
   if ( near.length < D.legalabb || far.length < D.legalabb )
      return null;
   let extra = grids.map( g => near.reduce( ( a, t ) => a + g[t], 0 )/near.length - middle( far.map( t => g[t] ) ) );
   return extra[0] < D.jel ? null : extra.map( v => v/extra[0] );
}

// Az ellenőrző pontok alapján dönt, ezeket a DBE sem látta. old: a képből számolt, GradientCorrectionre szabott ajánlás.
// Ha a köd kitölti a képet, a pontok egy része halvány ködön is lehet, ezért ott csak nagy különbségnél tér el tőle.
// A változatok mérése a pontokban. Az ajánlás és a táblázat is ezt használja, ezért csak egyszer számolja ki.
var hkPointResult = null;
function hkPointResults( images, variants )
{
   if ( !hkPointResult || hkPointResult.variants !== variants || hkPointResult.pont !== hkPoints )
   {
      let M = images.map( hkMeasure );
      hkPointResult = { variants: variants, pont: hkPoints, M: M, q: images.map( ( v, k ) => hkPointSpread( v, M[k] ) ), kept: hkHaloKept( images ) };
   }
   return hkPointResult;
}

function hkAdvise( old, images, variants )
{
   if ( !hkPointsFit( images[0] ) || hkPoints.proba.length < HK.hatterpont.legalabb )
      return old;
   let result = hkPointResults( images, variants ), base = result.M[0], q = result.q, kept = result.kept;
   let score = q.map( ( v, k ) => result.M[k].zero > base.zero + 0.0005 ? Infinity : v.feny + HK.dbe.szin*v.szin );
   let color = images[0].numberOfChannels >= 3, n = ( v, f ) => ( 100*q[v][f] ).toFixed( 1 );
   let figures = k => color ? L( "fényesség: %1 helyett %2, szín: %3 helyett %4", "brightness: %2 instead of %1, color: %4 instead of %3", n( 0, "feny" ), n( k, "feny" ), n( 0, "szin" ), n( k, "szin" ) )
                            : L( "%1 helyett %2", "%2 instead of %1", n( 0, "feny" ), n( k, "feny" ) );
   let clear = hkTarget == "galaxis" || hkTarget == "halmaz" || hkTarget == "kod";
   if ( !clear )
   {
      let k = variants.findIndex( v => v.fok == HK.dbe.fok );
      return k > 0 && score[k] < 0.6*score[old.index] && q[0].feny > HK.sarok
         ? { index: k, miert: L( "a köd nagy részt kitölt, de ez sokkal jobban kiegyenlíti a hátteret a többi változatnál (%1 az ellenőrző pontokon). Nézd meg, hogy a pontok valóban háttéren vannak-e, és megmaradt-e a halvány köd", "the nebula fills much of the frame, but this evens out the background much better than the other variants (%1 at the check points). Check that the points really are on background and that the faint nebulosity survives", figures( k ) ) }
         : old;
   }
   // Ami a célpont körüli halvány fényt elviszi, az csak akkor jöhet szóba, ha nélküle erős átmenet maradna.
   let all = score, lost = null, few = i => false, percent = i => Math.max( 0, Math.round( 100*kept[i] ) );
   if ( kept )
   {
      // Az egyenletes lejtés nem tudja követni a ködöt, ezért az mindig megengedett, és hozzá képest számít a veszteség.
      let even = variants.findIndex( v => v.fok == 1 ), limit = HK.halofeny.marad*( even < 0 ? 1 : Math.min( 1, Math.max( 0, kept[even] ) ) );
      few = i => ( variants[i].fok || 0 ) > 1 && kept[i] < limit;
      let gentle = score.map( ( v, i ) => few( i ) ? Infinity : v ), a = Math.min( ...score ), b = Math.min( ...gentle );
      if ( !( b > HK.halofeny.eros && b > 2*a ) )
      {
         score = gentle;
         if ( b > a )
            lost = all.indexOf( a );
      }
   }
   let best = Math.min( ...score ), order = variants.map( ( v, k ) => k ).sort( ( a, b ) => ( variants[a].fok || 0 ) - ( variants[b].fok || 0 ) );   // a kíméletesebb elöl
   let k = order.find( i => score[i] <= Math.max( HK.dbe.tures[0]*best, best + HK.dbe.tures[1] ) );
   if ( k === undefined )
      return old;
   let answer = k == 0
      ? { index: 0, miert: q[0].feny < 0.05
         ? L( "a háttér már egyenletes: az ellenőrző pontokon csak %1 egységnyit ingadozik, és a többi változat sem javít rajta sokat", "the background is already even: it varies by only %1 at the check points, and the other variants hardly improve on that", n( 0, "feny" ) )
         : L( "a háttér az ellenőrző pontokon ingadozik (%1), de ezen egyik változat sem javít sokat. Lehet, hogy néhány pont ködön van: a „Pontok módosítása” gombbal ellenőrizheted", "the background varies at the check points (%1), but none of the variants improves this much. Some points may be on nebulosity: check them with “Edit the points”", n( 0, "feny" ) ) }
      : { index: k, miert: L( "ez a legkíméletesebb változat, amely jól kiegyenlíti a hátteret (ingadozás az ellenőrző pontokon: %1). Nézd meg, hogy a halvány köd megmarad-e", "this is the gentlest variant that evens out the background well (variation at the check points: %1). Check that the faint nebulosity survives", figures( k ) ) };
   if ( lost !== null && lost != k )
      answer.miert = L( "%1. A(z) „%2” egyenletesebb lenne, de a célpont körüli halvány fényből csak %3% maradna meg", "%1. “%2” would be more even, but it would keep only %3% of the faint light around the target", answer.miert, variants[lost].nev, percent( lost ) );
   else if ( few( k ) )
      answer.miert = L( "%1. A célpont körüli fényből %2% marad meg, de ennek nagy része valószínűleg maga az erős átmenet volt. Nézd meg, hogy a célpont halvány külső részei megmaradtak-e", "%1. %2% of the light around the target is kept, but most of what is gone was probably the strong gradient itself. Check that the faint outer parts of the target survive", answer.miert, percent( k ) );
   return answer;
}

// A mérések a konzolra és a választások listájába.
function hkPointFigures( images, variants )
{
   if ( !hkPointsFit( images[0] ) )
      return null;
   let result = hkPointResults( images, variants ), q = result.q, kept = result.kept, names = variants.map( ( v, k ) => ( k + 1 ) + ". " + v.nev ), a = Math.max( ...names.map( t => t.length ) );
   let check = hkPoints.proba.length >= HK.hatterpont.legalabb, color = images[0].numberOfChannels >= 3;
   let used = hkPoints.pont.length, checked = hkPoints.proba.length;
   return () => [ String( check ? L( "A háttér ingadozása %1 ellenőrző ponton (a DBE %2 másik pontot használ):", "Variation of the background at %1 check points (DBE uses %2 other points):", checked, used )
                          : L( "A háttér ingadozása a %1 mintapontban (ellenőrző pont nincs elég):", "Variation of the background at the %1 sample points (too few check points):", used ) ) ]
      .concat( kept ? [ String( L( "(halvány fény: ennyi marad meg belőle a célpont körül)", "(faint light: how much of it is kept around the target)" ) ) ] : [] )
      .concat( names.map( ( t, k ) => t.padEnd( a + 2 ) + ( 100*q[k].feny ).toFixed( 1 ).padStart( 6 ) + ( color ? "   " + L( "szín: %1", "color: %1", ( 100*q[k].szin ).toFixed( 1 ) ) : "" ) +
                         ( kept ? "   " + L( "halvány fény: %1%", "faint light: %1%", Math.round( 100*kept[k] ) ) : "" ) ) );
}

// Több táblázat egymás után. A táblázat függvény, mert a nyelv váltásakor újra kell írni.
function hkJoinFigures( ...list )
{
   list = list.filter( f => f );
   return list.length ? () => [].concat( ...list.map( f => f() ) ) : null;
}

// ---------------------------------------------------------------------------
// NYÚJTÁS
// ---------------------------------------------------------------------------

function hkStretchParams( image, target )
{
   let med = image.median();
   let mad = 1.4826*image.MAD( med );
   let c0 = Math.min( Math.max( med - 2.8*mad, 0 ), 1 );
   let x = Math.max( med - c0, 1.0e-7 );
   return { c0: c0, m: Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( target, x ) ) ) };
}

// Csillagtalan képhez: a feketepontot és a középtónust úgy választja meg, hogy
// a háttér és a fényes köd is a kért szintre kerüljön.
function hkToneParams( M, target )
{
   let odds = y => y/( 1 - y );
   let R = odds( target[1] )/odds( target[0] );
   let c0 = ( R*M.med - M.p99 )/( R - 1 );
   c0 = Math.min( Math.max( c0, 0 ), Math.max( 0, M.p001 ) );   // legfeljebb 0,1% vágódik le
   let x = Math.max( ( M.med - c0 )/( 1 - c0 ), 1.0e-7 );
   return { c0: c0, m: Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( target[0], x ) ) ) };
}

function hkApplyStretch( win, s )
{
   let P = new HistogramTransformation;
   P.H = [ // árnyék, középtónus, csúcsfény, tartomány
      [ 0, 0.5, 1, 0, 1 ],
      [ 0, 0.5, 1, 0, 1 ],
      [ 0, 0.5, 1, 0, 1 ],
      [ s.c0, s.m, 1, 0, 1 ]
   ];
   hkExecute( P, win );
}

// Megjelenítéshez bitkép; lineáris képnél ideiglenes nyújtással.
function hkRender( win, linear, stretch )
{
   if ( !linear )
      return win.mainView.image.render();
   let tmp = hkClone( win, "HK_nezet" );
   try
   {
      hkApplyStretch( tmp, stretch || hkStretchParams( tmp.mainView.image, 0.20 ) );
      return tmp.mainView.image.render();
   }
   finally
   {
      hkClose( tmp );
   }
}

// ---------------------------------------------------------------------------
// MÉRÉSEK: az ajánlás alapjául szolgáló számok a konzolra és a választások listájába
// ---------------------------------------------------------------------------

// A képpont fényessége; színes képnél a három csatorna átlaga.
function hkLevel( image )
{
   return image.numberOfChannels == 1 ? ( x, y ) => image.sample( x, y, 0 )
                                      : ( x, y ) => ( image.sample( x, y, 0 ) + image.sample( x, y, 1 ) + image.sample( x, y, 2 ) )/3;
}

// A négy sarok sötét részének fényessége az előnézet nyújtásában (0-1): bal felső, jobb felső, bal alsó, jobb alsó.
function hkCornerLevels( M )
{
   let n = M.grids[0].length, G = Math.sqrt( n ), corner = [ [], [], [], [] ];
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   let m = Math.min( 0.5, Math.max( 1.0e-6, Math.mtf( 0.20, Math.max( M.med - c0, 1.0e-7 ) ) ) );
   for ( let i = 0; i < n; ++i )
   {
      let a = i % G, b = Math.floor( i/G ), x = M.grids.reduce( ( s, g ) => s + g[i], 0 )/M.grids.length;
      if ( ( a < 2 || a >= G - 2 ) && ( b < 3 || b >= G - 3 ) )
         corner[( a < 2 ? 0 : 1 ) + ( b < 3 ? 0 : 2 )].push( Math.mtf( m, Math.max( 0, ( x - c0 )/( 1 - c0 ) ) ) );
   }
   return corner.map( c => hkQuantile( hkSort( c ), 0.25 ) );
}

// Mennyire különbözik a négy sarok? Ha a köd kitölti a képet, a lejtés elvész benne, a sarkokon viszont még látszik.
function hkCornerSpread( M )
{
   let v = hkCornerLevels( M );
   return Math.max.apply( null, v ) - Math.min.apply( null, v );
}

// A kép mekkora része majdnem fekete a nyújtás után?
function hkDarkPart( image )
{
   image = hkReader( image );
   // 9 pont átlaga, különben a szemcse sötét képpontjai is fekete résznek számítanának.
   let W = image.width, H = image.height, d = Math.max( 1, Math.round( W/2000 ) ), v = hkLevel( image );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), n = 0, dark = 0;
   for ( let y = d; y < H - d; y += step )
      for ( let x = d; x < W - d; x += step, ++n )
      {
         let sum = 0;
         for ( let j = -d; j <= d; j += d )
            for ( let i = -d; i <= d; i += d )
               sum += v( x + i, y + j );
         if ( sum/9 <= 0.06 )
            ++dark;
      }
   return dark/n;
}

// Mennyit vett ki az egyik kép a másikhoz képest? Az eltérések középértéke.
function hkRemoved( a, b )
{
   a = hkReader( a );
   b = hkReader( b );
   let W = a.width, H = a.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), d = [];
   let ch = a.numberOfChannels == 1 ? [ 0 ] : [ 0, 1, 2 ];
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step )
         d.push( ch.reduce( ( s, k ) => s + Math.abs( a.sample( x, y, k ) - b.sample( x, y, k ) ), 0 )/ch.length );
   return hkQuantile( hkSort( d ), 0.5 );
}

// Finom részlet: mennyire tér el egy pont a környezetétől, átlagosan.
function hkDetail( image )
{
   image = hkReader( image );
   let W = image.width, H = image.height, v = hkLevel( image ), r = Math.max( 3, Math.round( W/300 ) );
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/40000 ) ) ), n = 0, sum = 0;
   for ( let y = r; y < H - r; y += step )
      for ( let x = r; x < W - r; x += step, ++n )
         sum += Math.abs( v( x, y ) - ( v( x - r, y ) + v( x + r, y ) + v( x, y - r ) + v( x, y + r ) )/4 );
   return n ? sum/n : 0;
}

// Azoknak a pontoknak az aránya, ahol a kép (a másik képhez képest) legalább ennyivel fényesebb.
function hkAbove( image, base, limit )
{
   image = hkReader( image );
   let v = hkLevel( image ), b = () => 0;
   if ( base )
      b = hkLevel( hkReader( base ) );
   let W = image.width, H = image.height, step = Math.max( 1, Math.floor( Math.sqrt( W*H/160000 ) ) ), n = 0, k = 0;
   for ( let y = 0; y < H; y += step )
      for ( let x = 0; x < W; x += step, ++n )
         if ( v( x, y ) - b( x, y ) >= limit )
            ++k;
   return k/n;
}

// A legnagyobb, beégett csillag szélessége képpontban a csúcs ötödénél, vagy 0. A nagy kiterjedésű ködmag nem számít.
function hkWidestStar( image, M )
{
   image = hkReader( image );
   let W = image.width, H = image.height, v = hkLevel( image ), s = 4, B = 64, limit = Math.max( 40, Math.round( 0.015*W ) );
   let tops = {}, best = 0;
   for ( let y = 0; y < H; y += s )
      for ( let x = 0; x < W; x += s )
      {
         let p = v( x, y ), key = Math.floor( y/B )*10000 + Math.floor( x/B );
         if ( p > 0.15 && ( !tops[key] || p > tops[key].p ) )
            tops[key] = { p: p, x: x, y: y };
      }
   for ( let t of Object.values( tops ).filter( t => t.p - M.med > 20*M.noise ).sort( ( a, b ) => b.p - a.p ).slice( 0, 60 ) )
   {
      let level = M.med + 0.2*( t.p - M.med ), width = 1.0e9;
      // Négy irányban, és a legkisebb számít, így a tüskék nem zavarnak.
      for ( let [ dx, dy ] of [ [ 1, 0 ], [ 0, 1 ], [ 1, 1 ], [ 1, -1 ] ] )
      {
         let n = 1;
         for ( let side of [ 1, -1 ] )
            for ( let d = 1; d <= limit; ++d, ++n )
            {
               let x = t.x + side*d*dx, y = t.y + side*d*dy;
               if ( x < 0 || y < 0 || x >= W || y >= H || v( x, y ) < level )
                  break;
            }
         width = Math.min( width, n*Math.sqrt( dx*dx + dy*dy ) );
      }
      if ( width < limit )
         best = Math.max( best, width );
   }
   return best;
}

// Az átlagos csillagméret, a legnagyobb csillag, és hogy ez kiugróan nagy-e. Az eredményt M megjegyzi.
function hkStarInfo( M, image )
{
   if ( !M.star )
   {
      let size = hkStarSize( image, M.med ), widest = hkWidestStar( image, M );
      M.star = { size: size, widest: widest, big: widest >= Math.max( 10, 3*( size || 4 ) ) };
   }
   return M.star;
}

function hkBigStarReason( M )
{
   return L( "van a képen nagyon fényes csillag (kb. %1 képpont széles), és az erősebb élesítés a leválasztása után gyűrűt hagyhat a helyén. A köd a csillagok leválasztása után külön kap élesítést",
             "there is a very bright star in the image (about %1 pixels wide), and stronger sharpening may leave a ring in its place after star removal. The nebula is sharpened separately once the stars are removed", M.star.widest.toFixed( 0 ) );
}

// Oszlopokba rendezett sorok. rows: [ [ név, érték, ... ] ]
function hkTable( heads, rows )
{
   let all = [ [ "" ].concat( heads ) ].concat( rows ).map( r => r.map( String ) );
   let width = all[0].map( ( h, i ) => Math.max.apply( null, all.map( r => r[i].length ) ) );
   return all.map( r => r.map( ( c, i ) => i == 0 ? c + " ".repeat( width[i] - c.length ) : " ".repeat( width[i] - c.length ) + c ).join( "  " ) );
}

// Az egyes változatok mért adatai. sets: [ { cim, images } ]; info: { M, image, base }.
// Függvényt ad vissza, amely a sorokat az éppen beállított nyelven írja ki, vagy null-t.
function hkFigures( kind, names, sets, info )
{
   let pc = v => ( 100*v ).toFixed( 1 ) + "%", hundred = v => ( 100*v ).toFixed( 1 );
   let table = ( heads, cells ) => () => hkTable( heads(), names.map( ( n, i ) => [ ( i + 1 ) + ". " + n ].concat( cells.map( c => c[i] ) ) ) );
   if ( kind == "eles" )
   {
      let s = hkStarInfo( info.M, info.image ), snr = hkSNR( info.M );
      return () => [ L( "Jel-zaj arány: %1", "Signal-to-noise ratio: %1", snr.toFixed( 0 ) ),
                     L( "Átlagos csillagméret: %1 képpont, a legnagyobb csillag: %2 képpont", "Average star size: %1 pixels, largest star: %2 pixels",
                        s.size ? s.size.toFixed( 1 ) : "-", s.widest ? s.widest.toFixed( 0 ) : "-" ) +
                     ( s.big ? L( " (kiugróan fényes)", " (exceptionally bright)" ) : "" ) ].map( String );
   }
   let images = sets[0].images;
   switch ( kind )
   {
   case "hatter":
      {
         let c = images.map( q => hkCornerLevels( hkMeasure( q ) ) );
         let f = table( () => [ L( "BF", "TL" ), L( "JF", "TR" ), L( "BA", "BL" ), L( "JA", "BR" ), L( "eltérés", "spread" ) ],
                       [ 0, 1, 2, 3 ].map( k => c.map( v => hundred( v[k] ) ) ).concat( [ c.map( v => hundred( Math.max.apply( null, v ) - Math.min.apply( null, v ) ) ) ] ) );
         return () => [ String( L( "A sarkok fényessége (bal/jobb felső, bal/jobb alsó):", "Brightness of the corners (top left/right, bottom left/right):" ) ) ].concat( f() );
      }
   case "zaj":
      {
         let cells = sets.map( s => {
            let n = s.images.map( q => hkMeasure( q ).noise );
            return n.map( v => ( 100*v/n[0] ).toFixed( 0 ) + "%" );
         } );
         return table( () => sets.map( s => sets.length == 1 ? L( "maradék szemcse", "remaining grain" ) : L( "szemcse: %1", "grain: %1", s.cim ) ), cells );
      }
   case "reszlet":
      {
         let d = images.map( hkDetail );
         return table( () => [ L( "finom részlet", "fine detail" ) ], [ d.map( v => ( 100*v/Math.max( d[0], 1.0e-9 ) ).toFixed( 0 ) + "%" ) ] );
      }
   case "szint":
   case "vilagositas":
      {
         let M = images.map( hkMeasure ), heads = [ L( "háttér", "backgr." ), L( "fényes", "bright" ), L( "fekete", "black" ), L( "beégett", "burnt" ) ];
         let cells = [ M.map( m => m.med.toFixed( 2 ) ), M.map( m => m.p99.toFixed( 2 ) ), images.map( q => pc( hkDarkPart( q ) ) ), images.map( q => pc( hkAbove( q, null, 0.98 ) ) ) ];
         // Ha a változatok fényessége nagyon eltér, a részlet mérőszáma csak a világosítást követné.
         if ( kind == "szint" )
         {
            let d = images.map( hkDetail );
            heads.push( L( "részlet", "detail" ) );
            cells.push( d.map( v => ( 100*v/Math.max( d[0], 1.0e-9 ) ).toFixed( 0 ) + "%" ) );
         }
         return table( () => heads, cells );
      }
   case "zold":
      return table( () => [ L( "zöldes rész", "greenish part" ) ], [ images.map( q => pc( hkMeasure( q ).green ) ) ] );
   case "csillag":
      return table( () => [ L( "csillagok a kép területén", "area covered by stars" ) ], [ images.map( q => ( 100*hkAbove( q, info.base, 0.10 ) ).toFixed( 2 ) + "%" ) ] );
   }
   return null;
}

// Kiírja a méréseket a konzolra. Hiba esetén a feldolgozás megy tovább nélkülük.
function hkPrintFigures( f )
{
   try
   {
      let figures = f();
      if ( figures )
      {
         console.writeln( "<end><cbr>  " + L( "Mérések:", "Measurements:" ) );
         for ( let line of figures() )
            console.writeln( "     " + line );
      }
      return figures;
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A méréseket nem sikerült kiírni: %1", "The measurements could not be shown: %1", e ) );
      return null;
   }
}

// A csillagok félértékszélessége képpontban, a csak csillagokat tartalmazó lineáris képen; null, ha kevés a mérhető.
function hkStarSize( image, background )
{
   image = hkReader( image );
   background = background || 0;
   let W = image.width, H = image.height, T = Math.min( 400, W, H ), found = [];
   let v = hkLevel( image ), raw = v;
   v = ( x, y ) => raw( x, y ) - background;
   for ( let [ fx, fy ] of [ [ 0.5, 0.5 ], [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ] ] )
   {
      let x0 = Math.round( fx*( W - T ) ), y0 = Math.round( fy*( H - T ) );
      for ( let y = y0 + 12; y < y0 + T - 12; ++y )
         for ( let x = x0 + 12; x < x0 + T - 12; ++x )
         {
            let p = v( x, y );
            if ( p < 0.01 || p > 0.60 )   // a halványak zajosak, a nagyon fényesek teteje lapos
               continue;
            let top = true;
            for ( let j = -2; j <= 2 && top; ++j )
               for ( let i = -2; i <= 2 && top; ++i )
                  if ( ( i || j ) && ( v( x + i, y + j ) > p || v( x + i, y + j ) == p && ( j < 0 || j == 0 && i < 0 ) ) )
                     top = false;
            if ( !top )
               continue;
            // Mind a négy irányban meddig csökken a felére?
            let sum = 0, ok = true;
            for ( let [ dx, dy ] of [ [ 1, 0 ], [ -1, 0 ], [ 0, 1 ], [ 0, -1 ] ] )
            {
               let a = p, d = 0;
               while ( ok && a > p/2 )
               {
                  let b = v( x + ( d + 1 )*dx, y + ( d + 1 )*dy );
                  if ( ++d > 10 )
                     ok = false;
                  else if ( b <= p/2 )
                     sum += d - 1 + ( a - p/2 )/Math.max( 1.0e-9, a - b );
                  a = b;
               }
            }
            if ( ok )
               found.push( { p: p, w: sum/2 } );
         }
   }
   if ( found.length < 10 )
      return null;
   // A fényesebb fele megbízhatóbb.
   found.sort( ( a, b ) => b.p - a.p );
   let w = hkSort( found.slice( 0, Math.max( 10, Math.ceil( found.length/2 ) ) ).map( f => f.w ) );
   return Math.min( 12, Math.max( 1, hkQuantile( w, 0.5 ) ) );
}

// Túljavítás: a kép egy része nullára esett, vagy a legsötétebb mező sokkal jobban elvált a
// háttértől, mint előtte. A szétválást a képek saját szórásához méri.
function hkOverdone( before, after )
{
   let depth = M => ( M.med - Math.min.apply( null, M.grids[0] ) )/Math.max( M.mad, 1.0e-9 );
   return after.zero > before.zero + 0.0005 || depth( after ) > Math.max( 1.5*depth( before ), 1.5 );
}

// BlurXTerminator csak a ködre, kézi PSF-fel: csillagok nélküli képen nincs miből automatikusan mérni.
function hkBlurXNebula( amount, psf )
{
   let P = hkBlurX( { correct_only: false, stars: 0, nonstellar: amount } );
   P.auto_nonstellar_psf = false;
   let key = [ "nonstellar_diameter", "nonstellar_psf_diameter", "psf_diameter" ].find( k => P[k] !== undefined );
   if ( !key )
      throw new Error( L( "Ennek a BlurXTerminator-verziónak nem ismerem a PSF-beállítását.", "The PSF setting of this BlurXTerminator version is unknown." ) );
   P[key] = psf;
   return P;
}

// ---------------------------------------------------------------------------
// LÉPÉSEK
//
// variants( state ) -> [ { nev, leiras, run( win, state ) } ]
// suggest( M, state, variants, results ) -> { index, miert }
// ---------------------------------------------------------------------------

function hkNoop() {}

var hkSteps = [
{
   nev: L( "Szélek levágása", "Crop edges" ),
   mit: L( "Leveszi az illesztésből és a ditherből maradt hibás széleket.", "Removes the bad edges left by registration and dithering." ),
   variants: () => [ 0, 1, 3 ].map( pc => ( {
      nev: pc == 0 ? L( "Nincs vágás", "No crop" ) : L( "Vágás: %1%", "Crop: %1%", pc ),
      leiras: pc == 0 ? L( "A teljes képmező megmarad.", "Keeps the full field." ) : L( "Minden oldalról %1% lekerül.", "Removes %1% from every side.", pc ),
      run: pc == 0 ? hkNoop : win => {
         let w = Math.round( win.mainView.image.width*pc/100 );
         let h = Math.round( win.mainView.image.height*pc/100 );
         hkCrop( win, w, h, w, h );
      }
   } ) ),
   suggest: ( M, state ) => {
      let b = hkBlackBorder( state.win.mainView.image );
      if ( b == 0 )
         return { index: 0, miert: L( "nem találtam fekete sávot a széleken. Ha halvány csíkot látsz, válaszd az 1%-ot", "no black border was found. If you see a faint strip at the edge, choose 1%" ) };
      return { index: b <= 1 ? 1 : 2, miert: L( "fekete sáv van a kép szélén, körülbelül %1%", "there is a black border, about %1%", b.toFixed( 1 ) ) };
   }
},
{
   nev: L( "Élesítés", "Sharpening" ),
   adat: "eles",
   mit: L( "BlurXTerminator: javítja a csillagokat, és visszahozza a köd részleteit.", "BlurXTerminator: corrects the stars and recovers nebula detail." ),
   crop: true,
   skip: true,
   variants: () => HK.blurx.map( b => ( {
      nev: b.nev,
      leiras: b.correct_only ? L( "A csillagokat javítja. A köd a csillagok leválasztása után külön kap élesítést, így fényes csillagnál kisebb a gyűrű esélye.", "Corrects the stars. The nebula is sharpened separately after star removal, so a ring around a bright star is less likely." )
                             : L( "Csillag: %1, köd: %2", "Stars: %1, nebula: %2", b.stars.toFixed( 2 ), b.nonstellar.toFixed( 2 ) ),
      run: ( win, state, result ) => {
         hkExecute( hkBlurX( b ), win );
         result.late = b.correct_only;   // a köd élesítése ilyenkor külön lépés
      }
   } ) ),
   suggest: ( M, state ) => hkStarInfo( M, state.win.mainView.image ).big
      ? { index: 0, miert: hkBigStarReason( M ) }
      : ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "a kép még zajos, az élesítés a zajból is mintázatot csinálna", "the image is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 1, miert: L( "ennyi jel elbírja, és nem lesz műviesen éles. Az erőset akkor válaszd, ha a szálak ott is természetesek", "the signal is good enough for it and the result does not look oversharpened. Choose the strong one only if the filaments still look natural" ) }
},
{
   nev: L( "Csillagok leválasztása", "Star removal" ),
   mit: L( "StarXTerminator közvetlenül az élesítés után, még a lineáris képen. Innentől minden lépés csak a ködöt éri.", "StarXTerminator right after sharpening, on the still linear image. From here on, every step affects only the nebula." ),
   variants: () => [
      { nev: L( "Csillagok nélkül", "Without stars" ), leiras: L( "A csillagok külön képre kerülnek.", "The stars go to a separate image." ),
        run: ( win, state, result ) => {
           hkExecute( hkSet( new StarXTerminator, { unscreen: false } ), win );
           let stars = hkClone( state.win, "HK_csillagok" );
           result.stars = stars;
           hkPixelMath( stars, stars.mainView.id + " - " + win.mainView.id );
        } },
      { nev: L( "Csillagokkal együtt", "With stars" ), leiras: L( "Nem választja szét a képet.", "Does not split the image." ), run: hkNoop }
   ],
   suggest: () => ( { index: 0, miert: L( "így sem a háttér kiegyenlítését, sem a nyújtást nem zavarják a csillagok", "this way the stars disturb neither the gradient removal nor the stretch" ) } )
},
{
   nev: L( "Köd élesítése", "Nebula sharpening" ),
   adat: "reszlet",
   mit: L( "BlurXTerminator a csillagok nélküli képen, kézi PSF-fel. A PSF méretét a script a leválasztott csillagokon méri meg.", "BlurXTerminator on the starless image with a manual PSF. The script measures the PSF size on the removed stars." ),
   crop: true,
   when: state => !!state.late && state.stars != null,
   variants: state => {
      let psf = hkStarSize( state.stars.mainView.image );
      if ( psf == null )
         console.warningln( "** " + L( "Kevés a mérhető csillag, ezért 4 képpontos PSF-fel számolok.", "Too few measurable stars, so a PSF of 4 pixels is used." ) );
      psf = psf || 4;
      return [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat( HK.blurx.filter( b => !b.correct_only ).map( b => ( {
         nev: b.nev,
         leiras: L( "Köd: %1, PSF: %2 képpont", "Nebula: %1, PSF: %2 pixels", b.nonstellar.toFixed( 2 ), psf.toFixed( 1 ) ),
         run: win => hkExecute( hkBlurXNebula( b.nonstellar, psf ), win )
      } ) ) );
   },
   suggest: M => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "a kép még zajos, az élesítés a zajból is mintázatot csinálna", "the image is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 1, miert: L( "a mérsékelt kiemeli a szálakat. Nézd meg a fényes csillagok helyét is, nem maradt-e ott gyűrű", "the moderate one brings out the filaments. Also check that no ring is left where the bright stars were" ) }
},
{
   nev: L( "Háttér kiegyenlítése", "Gradient removal" ),
   adat: "hatter",
   mit: L( "Kiveszi a fényszennyezés és a Hold okozta átmenetet. Az első változatok a GradientCorrectiont használják. A DBE csak a háttérpontokhoz igazodik, ezért a ködöt jobban kíméli.", "Removes gradients caused by light pollution and the Moon. The first variants use GradientCorrection. DBE fits only the background points, so it spares the nebula better." ),
   points: true,
   ownStretch: true,
   variants: state => [
      { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Nem nyúl a háttérhez.", "Leaves the background as it is." ), run: hkNoop },
      { fok: 1, nev: L( "Csak egyenletes lejtés", "Even slope only" ), leiras: L( "Egyetlen sima átmenetet vesz ki, a halvány ködöt nem követi.", "Removes one smooth slope and does not follow faint nebulosity." ),
        run: win => hkExecute( hkGC( true ), win ) },
      { fok: 3, nev: L( "Teljes", "Full" ), leiras: L( "Foltokat is kiegyenlít, de halvány ködöt is elvihet.", "Also evens out patches, but may remove faint nebulosity." ),
        run: win => hkExecute( hkGC( false ), win ) },
      { optional: true, fok: HK.dbe.fok, nev: L( "DBE a pontokkal", "DBE with the points" ), leiras: L( "Csak a háttérpontokhoz igazítja a hátteret.", "Fits the background only to the points." ),
           run: win => hkDBE( win ) }
   ].filter( v => v.fok != HK.dbe.fok || hkPointsFit( state.win.mainView.image ) ),
   meres: ( variants, results ) => hkPointFigures( results.map( r => r.win.mainView.image ), variants ),
   suggest: ( M, state, variants, results ) => {
      let old = () => {
         let g = hkGradient( M );
         if ( g.amplitude < 1 || g.r2 < 0.35 )
         {
            // Ha a köd kitölti a képet, a lejtés elvész benne, a sarkokon viszont még látszik.
            let A = results.map( r => hkMeasure( r.win.mainView.image ) ), before = hkCornerSpread( A[0] );
            let left = k => hkOverdone( A[0], A[k] ) ? 1 : hkCornerSpread( A[k] );
            let i = left( 2 ) < 0.6*left( 1 ) ? 2 : 1;   // a lejtés kíméletesebb, a teljes csak akkor kell, ha sokkal jobb
            if ( before > HK.sarok && left( i ) < 0.6*before )
               return { index: i, miert: L( "a köd kitölti a képet, de a négy sarok nem egyforma sötét, és ez kiegyenlíti őket. Nézd meg, megmaradt-e a halvány köd", "the nebula fills the frame, but the four corners are not equally dark, and this evens them out. Check whether the faint nebulosity survives" ) };
            return { index: 0, miert: L( "nem látszik egyirányú átmenet, az eltérések inkább magából a ködből jönnek", "there is no one-directional gradient; the differences seem to come from the nebula itself" ) };
         }
         return { index: 1, miert: L( "a háttér egy irányban lejt. Nézd meg, hogy a halvány ködfátyol megmarad-e, mert ez a lépés könnyen elviszi", "the background slopes in one direction. Check that the faint nebulosity survives, because this step can easily remove it" ) };
      };
      return hkAdvise( old(), results.map( r => r.win.mainView.image ), variants );
   }
},
{
   nev: L( "Zajszűrés", "Noise reduction" ),
   adat: "zaj",
   mixed: true,
   mit: L( "NoiseXTerminator a még lineáris képen.", "NoiseXTerminator on the still linear image." ),
   crop: true,
   skip: true,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Nincs zajszűrés.", "No noise reduction." ), run: hkNoop } ].concat( HK.noisex.map( ( d, i ) => ( {
      nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
      run: win => hkNoiseX( win, d )
   } ) ) ),
   suggest: M => {
      let s = hkSNR( M );
      if ( s < 6 )
         return { index: 3, miert: L( "a jel gyenge a zajhoz képest", "the signal is weak compared with the noise" ) };
      if ( s < 80 )
         return { index: 2, miert: L( "itt, a lineáris képen érdemes rendesen szűrni, hogy a nyújtás után már ne kelljen", "it is best to reduce noise properly here, on the linear image, so that little is needed after the stretch" ) };
      return { index: 1, miert: L( "nagyon jó a jel-zaj arány, elég egy kevés", "the signal-to-noise ratio is very good, so a little is enough" ) };
   }
},
{
   nev: L( "Nyújtás", "Stretch" ),
   adat: "vilagositas",
   mit: L( "Innentől látható, nem lineáris a kép.", "From here on the image is visible and nonlinear." ),
   stretches: true,
   variants: state => HK.nyujtas.map( ( t, i ) => ( {
      nev: [ L( "Sötétebb", "Darker" ), L( "Közepes", "Medium" ), L( "Világosabb", "Brighter" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: L( "Háttér: %1, fényes részek: legfeljebb %2", "Background: %1, highlights: up to %2", t[0].toFixed( 2 ), t[1].toFixed( 2 ) ),
      run: ( win, st, result ) => {
         let M = hkMeasure( win.mainView.image );
         // Kiterjedt ködnél a fényes oldal jóval hosszabb a sötétnél. Ha nem az
         // (kis galaxis, csillaghalmaz), a fényes célszint csak a zajt húzná szét,
         // ezért ott a szokásos, háttérhez igazított nyújtás fut.
         let extended = state.stars && M.p99 - M.med > 2*( M.med - M.p001 );
         let p = extended ? hkToneParams( M, t ) : hkStretchParams( win.mainView.image, t[0] );
         hkApplyStretch( win, p );
         result.stretch = p;
         if ( extended )
         {
            // Ha a feketepont korlátja miatt a köd laposabb maradt, görbe pótolja.
            let A = hkMeasure( win.mainView.image );
            if ( A.p99 < t[1] - 0.02 && A.p99 > A.med + 0.05 )
            {
               let P = new CurvesTransformation;
               P.K = [ [ 0, 0 ], [ A.med, A.med ], [ A.p99, t[1] ], [ 1, 1 ] ];
               hkExecute( P, win );
            }
         }
      }
   } ) ),
   suggest: M => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "halvány a jel, a világosabb nyújtás a zajt is felhozná", "the signal is faint, and a brighter stretch would bring up the noise too" ) }
      : { index: 1, miert: L( "a halvány részek is látszanak, és marad mozgástér a kontrasztnak", "the faint parts are visible and there is room left for contrast" ) }
},
{
   nev: L( "Fényes részek visszahúzása", "Highlight compression" ),
   adat: "szint",
   mit: L( "A görbe egyenletesen sötétíti a legfényesebb részt. A HDRMultiscaleTransform helyi részletet is kiemel, de a nagyon fényes magot eltorzíthatja.", "The curve darkens the brightest part evenly. HDRMultiscaleTransform also brings out local detail, but can distort a very bright core." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.csucs.map( ( k, i ) => ( {
         nev: i == 0 ? L( "Görbe, enyhe", "Curve, mild" ) : L( "Görbe, erős", "Curve, strong" ),
         leiras: L( "CurvesTransformation", "CurvesTransformation" ),
         run: win => {
            let P = new CurvesTransformation;
            P.K = k;
            hkExecute( P, win );
         }
      } ) ),
      HK.hdr.map( ( n, i ) => ( {
         nev: i == 0 ? L( "HDR, közepes", "HDR, medium" ) : L( "HDR, erős", "HDR, strong" ),
         leiras: L( "%1 réteg", "%1 layers", n ),
         run: win => {
            let P = new HDRMultiscaleTransform;
            P.numberOfLayers = n;
            P.numberOfIterations = 1;
            P.medianTransform = true;
            P.luminanceMask = true;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: M => hkTarget == "halmaz"
      ? { index: 2, miert: L( "a halmaz magjára a végén még rákerülnek a csillagok, ezért kell fölötte a hely. A HDR a magot foltosra szedné szét", "the stars are still to be added on top of the cluster core, so it needs headroom. HDR would break the core up into patches" ) }
      : ( M.p995 > 0.90 )
      ? { index: 2, miert: L( "a mag majdnem beég. A görbe visszahozza, és nem csinál benne sötét foltot, mint a HDR", "the core is almost burnt out. The curve recovers it without creating dark patches the way HDR does" ) }
      : { index: 3, miert: ( M.p995 > 0.80 ) ? L( "a legfényesebb részek közel vannak a beégéshez", "the brightest parts are close to burning out" ) : L( "részletesebb lesz a köd legfényesebb része, és a kép nem lesz lapos", "the brightest part of the nebula gains detail and the image does not look flat" ) }
},
{
   nev: L( "Porfelhők kiemelése", "Dust and faint detail" ),
   adat: "vilagositas",
   mit: L( "CurvesTransformation: világosítja a halvány porfelhőket, a hátteret és a fényes ködöt közben szinte a helyén hagyja.", "CurvesTransformation: brightens faint dust clouds while leaving the background and the bright nebula almost unchanged." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.por.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erős", "Strong" ),
         leiras: i == 0 ? L( "Kicsit világosabb porfelhők.", "Slightly brighter dust." ) : L( "Határozottan kijönnek a porfelhők.", "The dust stands out clearly." ),
         run: ( win, state, result ) => {
            // A görbe a kép saját hátteréhez igazodik.
            let b = Math.min( 0.30, Math.max( 0.02, hkMeasure( state.win.mainView.image ).p05 ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ b, b + 0.008*a ], [ b + 0.04, b + 0.04 + 0.033*a ], [ b + 0.10, b + 0.10 + 0.088*a ],
                    [ b + 0.22, b + 0.22 + 0.090*a ], [ b + 0.40, b + 0.40 + 0.042*a ], [ 1, 1 ] ];
            hkExecute( P, win );
            result.dust = true;
         }
      } ) ) ),
   suggest: ( M, state ) => state.broadband
      ? { index: 2, miert: L( "szélessávú szűrőnél így látszanak jól a porfelhők. Ha nincs por a képen, vagy zajos a háttér, válaszd a változatlant", "with a broadband filter this makes the dust clouds show well. If there is no dust in the image or the background is noisy, choose unchanged" ) }
      : { index: 0, miert: L( "keskenysávú képen a por alig látszik. Luminancia vagy RGB szűrős képnél próbáld az erőset", "dust is hardly visible in narrowband images. For luminance or RGB filter data, try the strong one" ) }
},
{
   nev: L( "Helyi kontraszt", "Local contrast" ),
   adat: "szint",
   mit: L( "LocalHistogramEqualization: kiemeli a szálakat és a sötét porsávokat.", "LocalHistogramEqualization: brings out filaments and dark dust lanes." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.lhe.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: win => {
            let P = new LocalHistogramEqualization;
            P.radius = 110;
            P.slopeLimit = 1.5;
            P.amount = a;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: () => hkTarget == "halmaz"
      ? { index: 0, miert: L( "csillaghalmaznál nincs köd, amelynek a szálait ki kellene emelni, és a magból sötét foltok lennének", "a star cluster has no nebula filaments to bring out, and the core would get dark patches" ) }
      : ( { index: 1, miert: L( "jobban látszanak a szálak, és a kép természetes marad", "the filaments show better and the image stays natural" ) } )
},
{
   nev: L( "Végső kontraszt", "Final contrast" ),
   adat: "szint",
   mit: L( "Finom S-görbe: sötétebb háttér, fényesebb köd.", "Gentle S-curve: darker background, brighter nebula." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      [ [ 0.90, 0.05 ], [ 0.78, 0.10 ] ].map( ( k, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit mélyebb háttér.", "Slightly darker background." ) : L( "Határozottan mélyebb háttér.", "Clearly darker background." ),
         run: ( win, state ) => {
            // A görbe alsó pontja a kép saját háttérszintjéhez igazodik.
            let m = Math.min( 0.35, Math.max( 0.02, state.win.mainView.image.median() ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ m, m*k[0] ], [ 0.60, 0.60 + k[1] ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: ( M, state, variants, results ) => state.dust
      ? { index: 0, miert: L( "ez a görbe visszasötétítené az előbb kiemelt porfelhőket", "this curve would darken the dust clouds you have just brought out" ) }
      : ( M.med < 0.07 )
      ? { index: 0, miert: L( "a háttér már most is nagyon sötét", "the background is already very dark" ) }
      : ( hkDarkPart( results[2].win.mainView.image ) < HK.sotetresz )
      ? { index: 2, miert: L( "az erősebbnél is alig lesz fekete rész, a köd viszont jobban kiemelkedik. Ha a halvány köd fontosabb, válaszd az enyhét", "even the stronger one leaves hardly any black areas, and the nebula stands out more. If the faint nebulosity matters more, choose the mild one" ) }
      : { index: 1, miert: L( "kicsit mélyebb lesz a háttér, és jobban kiemelkedik a köd", "the background gets slightly darker and the nebula stands out more" ) }
},
{
   nev: L( "Utolsó zajszűrés", "Final noise reduction" ),
   adat: "zaj",
   mixed: true,
   mit: L( "NoiseXTerminator a kész, nyújtott képen.", "NoiseXTerminator on the finished, stretched image." ),
   crop: true,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.vegsoZaj.map( ( d, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
         run: win => hkNoiseX( win, d )
      } ) ) ),
   suggest: ( M, state, variants, results ) => {
      // Amennyit a legerősebb változat kivenne, annyi a zaj.
      let noise = hkRemoved( results[0].win.mainView.image, results[results.length - 1].win.mainView.image );
      if ( noise > HK.zajhatar )
         return { index: 2, miert: L( "maradt még látható szemcse, az enyhe ezt nem venné ki. Ha a sötét felhők viaszosnak látszanak, válaszd az enyhét", "some grain is still visible, and the mild one would not remove it. If the dark clouds look waxy, choose the mild one" ) };
      return { index: 1, miert: L( "alig maradt zaj, csak egy leheletnyi kell", "little noise is left, only a touch is needed" ) };
   }
},
{
   nev: L( "Csillagok visszatétele", "Star recombination" ),
   adat: "csillag",
   mit: L( "A csillagok visszakerülnek a ködre.", "Puts the stars back onto the nebula." ),
   needsStars: true,
   variants: () => HK.csillag.map( ( k, i ) => ( {
      nev: [ L( "Visszafogott", "Restrained" ), L( "Közepes", "Medium" ), L( "Teltebb", "Fuller" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: [ L( "A ködé a főszerep.", "The nebula takes the lead." ), L( "Kiegyensúlyozott.", "Balanced." ), L( "Sok és fényes csillag.", "Many bright stars." ) ][i] || "",
      run: ( win, state ) => {
         let s = hkClone( state.stars, "HK_csillag_nyujtott" );
         try
         {
            hkApplyStretch( s, { c0: 0, m: Math.min( 0.5, state.stretch.m*k ) } );
            hkPixelMath( win, "1 - (1 - " + win.mainView.id + ")*(1 - " + s.mainView.id + ")" );
         }
         finally
         {
            hkClose( s );
         }
      }
   } ) ),
   suggest: ( M, state, variants, results ) => hkStarInfo( hkMeasure( state.stars.mainView.image ), state.stars.mainView.image ).big &&
                                               hkAbove( results[2].win.mainView.image, state.win.mainView.image, 0.10 ) < 0.01
      ? { index: 2, miert: L( "így fedi el legjobban a nagy csillag fénye a helyén maradt nyomot, és a csillagok még így is a kép kevesebb mint 1%-át foglalják el", "this way the glow of the large star best covers the trace left in its place, and the stars still take up less than 1% of the image" ) }
      : ( { index: 1, miert: L( "természetes marad, és a csillagok nem nyomják el a ködöt", "it stays natural and the stars do not overpower the nebula" ) } )
}
];

function hkSNR( M )
{
   return ( M.p95 - M.p05 )/M.noise;
}

function hkGC( simple )
{
   let P = new GradientCorrection;
   P.scale = 5;
   P.smoothness = 0.4;
   P.protection = true;
   P.protectionThreshold = 0.10;
   P.protectionAmount = 0.50;
   P.automaticConvergence = false;
   P.useSimplification = simple;
   P.simplificationDegree = 1;
   P.generateGradientModel = false;
   return P;
}

function hkNoiseX( win, denoise )
{
   hkExecute( hkSet( new NoiseXTerminator, {
      enable_color_separation: false,
      enable_frequency_separation: false,
      denoise: denoise,
      iterations: 2
   } ), win );
}

// ---------------------------------------------------------------------------
// ÖSSZEHASONLÍTÓ ABLAK
// ---------------------------------------------------------------------------

// Egy kép. A nagyítás és az eltolás minden képen együtt mozog.
class HKPanel extends Frame
{
   constructor( parent, bitmap, shared )
   {
      super( parent );
      this.bitmap = bitmap;
      this.shared = shared;
      this.cache = null;
      this.cacheScale = 0;
      this.setScaledMinSize( 190, 180 );   // hat változat is kiférjen egymás mellé

      this.onPaint = () => this.paint();
      this.onResize = () => this.update();

      this.onMouseWheel = ( x, y, delta ) => {
         let levels = [ 0, 0.5, 1, 2 ];   // 0 = teljes kép
         let i = levels.indexOf( shared.zoom );
         i = Math.min( levels.length - 1, Math.max( 0, i + ( delta > 0 ? 1 : -1 ) ) );
         if ( levels[i] == shared.zoom )
            return;
         let g = this.geometry();
         let px = ( x - g.x )/g.w, py = ( y - g.y )/g.h;
         shared.zoom = levels[i];
         let s = this.scale();
         shared.cx = px - ( x - this.width/2 )/( this.bitmap.width*s );
         shared.cy = py - ( y - this.height/2 )/( this.bitmap.height*s );
         shared.refresh();
      };
      this.onMousePress = ( x, y ) => {
         this.drag = { x: x, y: y, cx: shared.cx, cy: shared.cy };
      };
      this.onMouseMove = ( x, y ) => {
         if ( !this.drag || shared.zoom == 0 )
            return;
         let s = this.scale();
         shared.cx = this.drag.cx - ( x - this.drag.x )/( this.bitmap.width*s );
         shared.cy = this.drag.cy - ( y - this.drag.y )/( this.bitmap.height*s );
         shared.refresh();
      };
      this.onMouseRelease = () => {
         this.drag = null;
      };
   }

   scale()
   {
      if ( this.shared.zoom > 0 )
         return this.shared.zoom;
      return Math.max( 0.01, Math.min( this.width/this.bitmap.width, this.height/this.bitmap.height ) );
   }

   geometry()
   {
      let s = this.scale();
      let w = this.bitmap.width*s, h = this.bitmap.height*s;
      let place = ( size, full, c ) => {
         if ( full <= size )
            return ( size - full )/2;
         return Math.min( 0, Math.max( size - full, size/2 - c*full ) );
      };
      return { s: s, w: w, h: h,
               x: Math.round( place( this.width, w, this.shared.cx ) ),
               y: Math.round( place( this.height, h, this.shared.cy ) ) };
   }

   paint()
   {
      let g = new Graphics( this );
      try
      {
         g.fillRect( 0, 0, this.width, this.height, new Brush( 0xff202020 ) );
         let q = this.geometry();
         if ( q.s >= 1 )
         {
            // Csak a látható rész kerül kirajzolásra.
            let sx0 = Math.max( 0, Math.floor( -q.x/q.s ) );
            let sy0 = Math.max( 0, Math.floor( -q.y/q.s ) );
            let sx1 = Math.min( this.bitmap.width,  Math.ceil( ( this.width - q.x )/q.s ) );
            let sy1 = Math.min( this.bitmap.height, Math.ceil( ( this.height - q.y )/q.s ) );
            if ( sx1 > sx0 && sy1 > sy0 )
               g.drawScaledBitmapRect( q.x + sx0*q.s, q.y + sy0*q.s, q.x + sx1*q.s, q.y + sy1*q.s,
                                       this.bitmap, sx0, sy0, sx1, sy1 );
         }
         else
         {
            if ( this.cache == null || this.cacheScale != q.s )
            {
               this.dropCache();
               this.cache = this.bitmap.scaledTo( Math.max( 1, Math.round( q.w ) ), Math.max( 1, Math.round( q.h ) ) );
               this.cacheScale = q.s;
            }
            g.drawBitmap( q.x, q.y, this.cache );
         }
         if ( this.overlay )
            this.overlay( g, q );
      }
      finally
      {
         g.end();
      }
   }

   dropCache()
   {
      if ( this.cache != null )
         this.cache.clear();
      this.cache = null;
   }
}

// Az ablak a képernyő bal felső sarkából indul, és akkora, hogy a képek kitöltsék a helyüket, üres keret nélkül.
// Először a lehető legnagyobb; megjelenéskor, a valódi méretek ismeretében a felesleges része lekerül.
function hkFitWindow( dialog, panels, bitmap )
{
   let screen = dialog.availableScreenRect, known = screen && screen.width > 800 && screen.height > 600, k = dialog.displayPixelRatio || 1, done = false;
   // Alul marad hely a konzolnak.
   if ( known )
      dialog.resize( Math.round( 0.99*screen.width ), Math.round( 0.86*screen.height ) );
   else
      dialog.resize( Math.round( 1280*k ), Math.round( 760*k ) );
   dialog.onShow = () => {
      if ( done )
         return;
      done = true;
      try
      {
         let n = panels.length, w = panels[0].width, h = panels[0].height, ratio = bitmap.width/bitmap.height;
         if ( w > 0 && h > 0 && ratio > 0 )
         {
            let extraW = Math.floor( n*( w - h*ratio ) ), extraH = Math.floor( h - w/ratio );
            if ( extraH > 2 )
               dialog.resize( dialog.width, dialog.height - extraH );
            else if ( extraW > 2*n )
               dialog.resize( dialog.width - extraW, dialog.height );
         }
         dialog.move( known ? screen.x0 : 0, known ? screen.y0 : 0 );
      }
      catch ( e )
      {
         console.warningln( "** " + L( "Az ablakot nem sikerült méretezni: %1", "Could not size the window: %1", e ) );
      }
   };
}

// Rövid súgó és a projekt oldala.
var HK_LINK = "https://github.com/Catpool72/MonoKidolgozo";

function hkHelp()
{
   let yes = hkAsk( L( "<p><b>%1 %2</b></p><p>Minden lépésnél több változatot látsz egymás mellett. A script megjelöli, melyiket javasolja, de te döntesz. Görgővel nagyíthatsz, húzással mozgathatod a képeket, és bármikor visszaléphetsz.</p><p>Részletes leírás, új változatok és hibajelzés:<br/>%3</p><p>Megnyissam az oldalt a böngészőben?</p>",
                       "<p><b>%1 %2</b></p><p>Each step shows several variants side by side. The script marks the one it recommends, but the choice is yours. Zoom with the mouse wheel, drag to pan, and go back at any time.</p><p>Documentation, new versions and problem reports:<br/>%3</p><p>Open the page in your browser?</p>",
                       HK_TITLE, HK_VERSION, HK_LINK ) );
   if ( !yes )
      return;
   try
   {
      Dialog.openBrowser( HK_LINK );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A böngészőt nem sikerült megnyitni. A cím: %1", "Could not open the browser. The address is: %1", HK_LINK ) );
   }
}

class HKDialog extends Dialog
{
   // info: { szam, osszes, step, bitmaps, variants, suggestion, next, canBack }
   constructor( info )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;

      // Minden felirat egy függvény, így nyelvváltáskor újra kiírható.
      this.labels = [];
      let show = f => {
         this.labels.push( f );
         f();
      };

      show( () => this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + info.szam + "/" + info.osszes + ". " + info.step.nev );

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      show( () => this.head.text = "<p><b>" +
         L( "%1/%2. lépés: %3", "Step %1 of %2: %3", info.szam, info.osszes, info.step.nev ) + "</b><br/>" +
         info.step.mit + "</p>" +
         ( hkStopReason ? "<p><b>" + L( "Miért állt meg itt?", "Why did it stop here?" ) + "</b> " + hkStopReason + "</p>" : "" ) + "<p><b>" +
         L( "Javaslatom: %1</b>, mert %2.", "Recommended: %1</b>, because %2.",
            info.variants[info.suggestion.index].nev, info.suggestion.miert ) + "</p>" );

      // Nyelvváltó a jobb felső sarokban.
      let langRow = new HorizontalSizer;
      langRow.spacing = 4;
      this.langButtons = [ "hu", "en" ].map( lang => {
         let b = new PushButton( this );
         b.text = lang.toUpperCase();
         b.toolTip = lang == "hu" ? "Magyar" : "English";
         b.setFixedWidth( 5*this.font.width( "M" ) );
         b.onClick = () => {
            hkSetLanguage( lang );
            for ( let f of this.labels )
               f();
         };
         show( () => b.enabled = hkLang != lang );
         langRow.add( b );
         return b;
      } );
      let langCol = new VerticalSizer;
      langCol.add( langRow );
      langCol.addStretch();
      let top = new HorizontalSizer;
      top.spacing = 8;
      top.add( this.head, 100 );
      top.add( langCol );

      let shared = { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {
         for ( let p of this.panels )
            p.update();
      } };
      this.panels = [];

      let row = new HorizontalSizer;
      row.spacing = 8;
      info.variants.forEach( ( v, i ) => {
         let best = i == info.suggestion.index;
         let panel = new HKPanel( this, info.bitmaps[i], shared );
         this.panels.push( panel );

         let label = new Label( this );
         label.useRichText = true;
         show( () => label.text = "<b>" + ( i + 1 ) + ". " + v.nev +
                                  ( best ? L( " - ezt javaslom", " - recommended" ) : "" ) + "</b><br/>" + v.leiras );

         let button = new PushButton( this );
         show( () => button.text = String( best ? L( "Ezt választom (javasolt)", "Choose this (recommended)" )
                                                : L( "Ezt választom", "Choose this" ) ) );
         button.defaultButton = best;
         button.onClick = () => this.finish( { action: "pick", index: i } );

         let col = new VerticalSizer;
         col.spacing = 6;
         col.add( label );
         col.add( panel, 100 );
         col.add( button );
         row.add( col, 100 );
      } );

      this.foot = new Label( this );
      this.foot.wordWrapping = true;
      show( () => this.foot.text =
         ( info.step.crop ? L( "Ez egy kivágat a képből; a kiválasztott változat a teljes képen fut le. ",
                               "This is a crop of the image; the variant you choose is applied to the full image. " ) : "" ) +
         L( "Görgővel nagyíthatsz, húzással mozgathatod a képet, mindegyik együtt mozog. ",
            "Zoom with the mouse wheel and drag to pan; all images move together. " ) +
         ( info.next ? L( "Utána ezt javaslom: %1.", "Next suggested step: %1.", info.next )
                     : L( "Ez az utolsó lépés.", "This is the last step." ) ) );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, action, enabled ) => {
         let b = new PushButton( this );
         show( () => b.text = String( text ) );
         b.enabled = enabled;
         b.onClick = () => this.finish( { action: action } );
         buttons.add( b );
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), "back", info.canBack );
      add( L( "Lépés kihagyása", "Skip this step" ), "skip", !info.step.stretches );
      let help = new PushButton( this );
      show( () => help.text = String( L( "Súgó", "Help" ) ) );
      help.toolTip = HK_LINK;
      help.onClick = () => hkHelp();
      buttons.add( help );
      if ( info.step.crop )
         add( L( "Másik részlet", "Another area" ), "area", true );
      if ( info.step.points )
         add( L( "Pontok módosítása", "Edit the points" ), "area", true );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), "pause", true );
      add( L( "Befejezés itt", "Finish here" ), "stop", true );
      add( L( "Mégsem", "Cancel" ), "cancel", true );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 8;
      this.sizer.add( top );
      this.sizer.add( row, 100 );
      this.sizer.add( this.foot );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, this.panels, info.bitmaps[0] );
   }

   finish( choice )
   {
      this.choice = choice;
      this.ok();
   }
}

// ---------------------------------------------------------------------------
// MEGÁLLÁS ÉS FOLYTATÁS
//
// Megálláskor a munkaképek XISF-fájlba, a többi adat egy szövegfájlba kerül.
// A felhasználó a megnyitva hagyott képeken azt csinál, amit akar; a script a következő indításkor
// a módosított képekkel folytatja.
// ---------------------------------------------------------------------------

var HK_PAUSE_KEY = "GuidedMonoProcessing/paused";

// A félbehagyott kidolgozások állapotfájljai, a legrégebbitől a legújabbig.
function hkPausedList()
{
   try
   {
      let list = JSON.parse( String( Settings.read( HK_PAUSE_KEY, DataType.String ) ) );
      return Array.isArray( list ) ? list.filter( p => File.exists( p ) ) : [];
   }
   catch ( e )
   {
      return [];
   }
}

function hkRememberPaused( list )
{
   try
   {
      Settings.write( HK_PAUSE_KEY, DataType.String, JSON.stringify( list.slice( -10 ) ) );
      return true;
   }
   catch ( e )
   {
      console.warningln( "** " + e );
      return false;
   }
}

// Ugyanaz az érték vagy függvény mindkét nyelven.
function hkInBoth( f )
{
   let saved = hkLang, both = {};
   try
   {
      for ( let lang of [ "hu", "en" ] )
      {
         hkLang = lang;
         both[lang] = f();
      }
   }
   finally
   {
      hkLang = saved;
   }
   return both;
}

function hkFreeze( text )
{
   return text instanceof HKText ? hkInBoth( () => String( text ) ) : text == null ? null : String( text );
}

function hkThaw( text )
{
   return text != null && typeof text == "object" ? L( text.hu, text.en ) : text;
}

// Minden képpontot összegez, a helyével súlyozva: ebből látszik, hozzányúltak-e a képhez.
function hkSignature( image )
{
   image = hkReader( image );
   let sum = 0;
   for ( let y = 0; y < image.height; ++y )
      for ( let x = 0; x < image.width; ++x )
         for ( let k = 0; k < image.numberOfChannels; ++k )
            sum += image.sample( x, y, k )*( x % 97 + 1 )*( y % 89 + 1 )*( k + 1 );
   return sum;
}

function hkStamp( d )
{
   let two = n => ( n < 10 ? "0" : "" ) + n;
   return { file: d.getFullYear() + two( d.getMonth() + 1 ) + two( d.getDate() ) + "_" + two( d.getHours() ) + two( d.getMinutes() ) + two( d.getSeconds() ),
            text: d.getFullYear() + "-" + two( d.getMonth() + 1 ) + "-" + two( d.getDate() ) + " " + two( d.getHours() ) + ":" + two( d.getMinutes() ) };
}

// Mit kell elmenteni, és hogyan áll belőle vissza az állapot?
function hkSourceMap( src )
{
   return { kep: src };
}

function hkFolderSource( src )
{
   return src;
}

function hkStateWindows( state )
{
   return { kep: state.win, csillagok: state.stars };
}

function hkStateData( state )
{
   return { stretch: state.stretch, late: !!state.late, dust: !!state.dust, broadband: !!state.broadband, celpont: hkTarget, pontok: hkPoints };
}

function hkStateFrom( w, data )
{
   hkTarget = data.celpont || "auto";
   hkPoints = data.pontok || null;
   return Object.assign( { win: w.kep, stars: w.csillagok || null, starless: null, starsBack: false }, data );
}

function hkSourceFrom( sources )
{
   return sources.kep;
}

function hkMainKey()
{
   return "kep";
}

// A megnyitott munkakép nevének vége.
function hkRole( key )
{
   return key == "kep" ? "" : L( "_csillagok", "_stars" );
}

// A megállások fájljai ebbe az almappába kerülnek, a végén a script felajánlja a törlésüket.
var HK_PAUSE_DIR = "pause_temp";
var hkTemps = [];   // ennek a kidolgozásnak az eddigi megállásai (állapotfájlok)

function hkPauseSubfolder( dir )
{
   let sub = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + HK_PAUSE_DIR;
   try
   {
      if ( !File.directoryExists( sub ) )
         File.createDirectory( sub, true );
      if ( File.directoryExists( sub ) )
         return sub;
   }
   catch ( e )
   {
      console.warningln( "** " + e );
   }
   console.warningln( "** " + L( "Az almappát nem sikerült létrehozni, a fájlok a kép mellé kerülnek: %1", "The subfolder could not be created, so the files go next to the image: %1", sub ) );
   return dir;
}

// A kész kidolgozás után: törölje-e a megállásokhoz mentett fájlokat?
function hkCleanPause()
{
   let files = [], add = p => {
      if ( p && files.indexOf( p ) < 0 && File.exists( p ) )
         files.push( p );
   };
   for ( let path of hkTemps )
      try
      {
         if ( File.exists( path ) )
            for ( let f of hkLoadPaused( path ).fajlok )
               add( f.fajl );
         add( path );
      }
      catch ( e )
      {
         console.warningln( "** " + path + ": " + e );
      }
   if ( files.length == 0 ||
        !hkAsk( L( "<p>A megállásokhoz %1 ideiglenes fájl készült. Töröljem őket?</p><p>A megnyitott félbehagyott képek ablaka is bezárul. A kész kép, a választásaid listája és az eredeti kép megmarad.</p>",
                   "<p>%1 temporary files were saved when you paused. Delete them?</p><p>The windows of the paused images will be closed too. The finished image, the list of your choices and the original image are kept.</p>", files.length ) ) )
      return;
   let failed = [];
   for ( let win of ImageWindow.windows.slice() )
      if ( files.some( f => hkSamePath( win.filePath, f ) ) )
         win.forceClose();
   for ( let f of files )
      try
      {
         File.remove( f );
      }
      catch ( e )
      {
         failed.push( f );
      }
   // Az almappa csak akkor törlődik, ha üres maradt.
   for ( let dir of files.map( f => File.extractDrive( f ) + File.extractDirectory( f ) ).filter( ( d, i, a ) => a.indexOf( d ) == i && d.replace( /^.*[\/\\](?=.)/, "" ).replace( /[\/\\]$/, "" ) == HK_PAUSE_DIR ) )
      try
      {
         File.removeDirectory( dir );
      }
      catch ( e )
      {
         // más kidolgozás fájljai is vannak benne
      }
   if ( failed.length )
      console.warningln( "** " + L( "Ezeket nem sikerült törölni: %1", "These could not be deleted: %1", failed.join( ", " ) ) );
   else
      console.noteln( "<end><cbr>* " + L( "Az ideiglenes fájlok törölve.", "The temporary files have been deleted." ) );
}

// Az eredeti kép mappája, vagy amit a felhasználó választ; null, ha egyik sincs.
function hkPauseFolder( src )
{
   if ( src.filePath )
      return File.extractDrive( src.filePath ) + File.extractDirectory( src.filePath );
   let d = new GetDirectoryDialog;
   d.caption = String( L( "Hová mentsem a félbehagyott kidolgozást?", "Where should the paused processing be saved?" ) );
   return d.execute() ? d.directory : null;
}

function hkSaveWindow( win, path )
{
   if ( win.saveAs( path, false, false, false, false ) === false )
      throw new Error( L( "A képet nem sikerült elmenteni: %1", "The image could not be saved: %1", path ) );
}

// Elmenti az állapotot az i. lépés előtt. Hamis, ha a felhasználó nem választott mappát.
function hkPause( state, i, src, baseId )
{
   let sources = hkSourceMap( src ), dir = hkPauseFolder( hkFolderSource( src ) );
   if ( !dir )
      return false;
   dir = hkPauseSubfolder( dir );
   let now = hkStamp( new Date ), base = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + baseId + "_folytatas_" + now.file, path = base + ".json";
   console.noteln( "<end><cbr>* " + L( "A félbehagyott kidolgozás mentése...", "Saving the paused processing..." ) );
   console.flush();
   CoreApplication.processEvents();

   // Ugyanaz a kép több szerepben is előfordulhat, elég egyszer elmenteni.
   let windows = hkStateWindows( state ), saved = [], kepek = {};
   for ( let k of Object.keys( windows ).filter( k => windows[k] ) )
   {
      let n = saved.findIndex( e => e.win === windows[k] );
      if ( n < 0 )
      {
         let img = windows[k].mainView.image, file = base + "_" + k + ".xisf";
         let info = { fajl: file, szelesseg: img.width, magassag: img.height, csatornak: img.numberOfChannels, median: hkMeasure( img ).med, ujjlenyomat: hkSignature( img ) };
         hkSaveWindow( windows[k], file );
         n = saved.push( { win: windows[k], key: k, info: info } ) - 1;
      }
      kepek[k] = n;
   }
   let forras = {};
   for ( let k in sources )
      if ( sources[k] )
         forras[k] = { id: sources[k].mainView.id, filePath: sources[k].filePath ? String( sources[k].filePath ) : "", megoldas: !!sources[k].hasAstrometricSolution };
   let data = {
      program: HK_TITLE, verzio: HK_VERSION, mikor: now.text,
      lepes: hkSteps[i].nev.hu, lepesNev: hkFreeze( hkSteps[i].nev ), szam: i + 1,
      baseId: baseId, forras: forras, kepek: kepek, fajlok: saved.map( e => e.info ),
      recept: hkRecipe, elozmeny: hkTemps,
      linear: !!state.linear, adatok: hkStateData( state ),
      log: state.log.map( hkFreeze ),
      rec: state.rec.map( e => ( { nev: hkFreeze( e.nev ), v: hkFreeze( e.v ), leiras: hkFreeze( e.leiras ), javaslat: hkFreeze( e.javaslat ),
                                   jegyzet: hkFreeze( e.jegyzet ), kezi: !!e.kezi, sorszam: e.sorszam || 0, meres: e.meres ? hkInBoth( e.meres ) : null } ) )
   };
   // Csak ASCII-karakterek, így a fájl kódolása nem számít.
   let text = JSON.stringify( data, null, 1 ).replace( /[^\x00-\x7e]/g, c => "\\u" + ( "000" + c.charCodeAt( 0 ).toString( 16 ) ).slice( -4 ) );
   hkWriteText( path, text.split( "\n" ) );
   if ( JSON.stringify( hkLoadPaused( path ) ) !== JSON.stringify( data ) )
      throw new Error( L( "Az állapotfájlt nem sikerült visszaolvasni: %1", "The state file could not be read back: %1", path ) );
   if ( !hkRememberPaused( hkPausedList().concat( [ path ] ) ) )
      throw new Error( L( "Nem sikerült megjegyezni a félbehagyott kidolgozást.", "The paused processing could not be registered." ) );

   for ( let e of saved )
      hkShow( e.win, baseId + L( "_felbehagyott", "_paused" ) + hkRole( e.key ) );
   let main = windows[hkMainKey( windows )];
   main.bringToFront();
   console.noteln( "<end><cbr>* " + L( "Elmentve: %1", "Saved: %1", path ) );
   let others = saved.filter( e => e.win !== main ).map( e => e.win.mainView.id );
   ( new MessageBox( "<p>" + L( "A kidolgozás a(z) %1. lépésnél áll: <b>%2</b>.", "Processing is paused at step %1: <b>%2</b>.", i + 1, hkSteps[i].nev ) + "</p><p>" +
                     L( "Most dolgozhatsz ezen a képen: <b>%1</b>.", "You can now work on this image: <b>%1</b>.", main.mainView.id ) + " " +
                     ( others.length ? L( "A többi munkaképet is módosíthatod: %1.", "You can also modify the other working images: %1.", others.join( ", " ) ) + " " : "" ) +
                     L( "Ha kész vagy, indítsd el újra a scriptet, és a módosított képekkel folytatja.", "When you are done, start the script again and it will continue with the modified images." ) + "</p><p>" +
                     L( "Ne vágd, ne forgasd és ne méretezd át őket.", "Do not crop, rotate or resize them." ) + " " +
                     ( state.linear ? L( "A képek még lineárisak: ne nyújtsd meg, csak az STF-et használd a megnézésükhöz.", "The images are still linear: do not stretch them, use only the STF to view them." ) + " " : "" ) +
                     L( "Ha közben bezárod a módosított képet vagy a PixInsightot, előbb mentsd el (Ctrl+S).", "If you close the modified image or PixInsight in the meantime, save it first (Ctrl+S)." ) + "</p>",
                     HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
   return true;
}

function hkLoadPaused( path )
{
   let d = JSON.parse( String( File.readTextFile( path ) ) );
   if ( d.fajlok )
      return d;
   // Az 1.19 és a korábbi verziók állapotfájlja: a képek adatai még nem voltak külön listában.
   let info = ( file, sign ) => ( { fajl: file, szelesseg: d.szelesseg, magassag: d.magassag, csatornak: 1, median: d.median, ujjlenyomat: sign } );
   return Object.assign( {}, d, {
      forras: { kep: d.forras }, kepek: d.csillagok ? { kep: 0, csillagok: 1 } : { kep: 0 },
      fajlok: [ info( d.kep, d.ujjlenyomat ) ].concat( d.csillagok ? [ info( d.csillagok, null ) ] : [] ),
      adatok: { stretch: d.stretch, late: d.late, dust: d.dust, broadband: d.broadband }
   } );
}

function hkSamePath( a, b )
{
   let norm = p => String( p || "" ).replace( /\\/g, "/" ).toLowerCase();
   return norm( a ) != "" && norm( a ) == norm( b );
}

// Munkapéldány a félbehagyott képről. Ha a kép meg van nyitva, a nyitott, akár el sem mentett változat számít.
function hkPausedWindow( data, id )
{
   let path = data.fajl, win = ImageWindow.windows.find( w => hkSamePath( w.filePath, path ) ), opened = false;
   if ( !win )
   {
      if ( !File.exists( path ) )
         throw new Error( L( "Nem találom ezt a képet: %1", "Cannot find this image: %1", path ) );
      win = ImageWindow.open( path )[0];
      opened = true;
      if ( !win || win.isNull )
         throw new Error( L( "Nem sikerült megnyitni ezt a képet: %1", "Could not open this image: %1", path ) );
   }
   try
   {
      let img = win.mainView.image;
      if ( img.width != data.szelesseg || img.height != data.magassag )
         throw new Error( L( "Megváltozott a kép mérete (%1), ezért a többi munkakép már nem illik rá. Vond vissza a vágást vagy az átméretezést, és indítsd újra a scriptet.",
                             "The size of the image has changed (%1), so the other working images no longer fit it. Undo the crop or resize and start the script again.", win.mainView.id ) );
      if ( img.numberOfChannels != data.csatornak )
         throw new Error( L( "Megváltozott a csatornák száma (mono vagy színes): %1", "The number of channels has changed (mono or color): %1", win.mainView.id ) );
      return hkClone( win, id );
   }
   finally
   {
      if ( opened )
         win.forceClose();
   }
}

// Mit csinált kézzel a felhasználó? Rövid szöveg a választások listájába; üres, ha nem ír semmit.
class HKNoteDialog extends Dialog
{
   constructor()
   {
      super();
      this.windowTitle = HK_TITLE + " " + HK_VERSION;
      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.setScaledMinWidth( 560 );
      this.head.text = String( L( "<p><b>Mit módosítottál kézzel a képen?</b><br/>Bekerül a választásaid listájába, így később is tudni fogod. Például: GradientCorrection, 2-es fok, CloneStamp. Üresen is hagyhatod.</p>",
                                  "<p><b>What did you change in the image by hand?</b><br/>It goes into the list of your choices, so you will know it later. For example: GradientCorrection, degree 2, CloneStamp. You can leave it empty.</p>" ) );
      this.edit = new Edit( this );
      this.okButton = new PushButton( this );
      this.okButton.text = String( L( "Folytatás", "Continue" ) );
      this.okButton.defaultButton = true;
      this.okButton.onClick = () => this.ok();
      let buttons = new HorizontalSizer;
      buttons.addStretch();
      buttons.add( this.okButton );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( this.edit );
      this.sizer.add( buttons );
      this.adjustToContents();
   }
}

function hkAskNote()
{
   try
   {
      let dialog = new HKNoteDialog;
      return dialog.execute() ? String( dialog.edit.text ).replace( /[<>]/g, "" ).replace( /%(?=\d)/g, "% " ).replace( /\s+/g, " " ).trim() : "";
   }
   catch ( e )
   {
      console.warningln( "** " + e );   // megjegyzés nélkül is folytatható
      return "";
   }
}

// Megkérdezi, folytassa-e a félbehagyott kidolgozást.
// null: új kidolgozás; false: kilépés; különben { path, i, baseId, src, state }.
function hkResume()
{
   let list = [];
   for ( let path of hkPausedList() )
      try
      {
         list.push( { path: path, data: hkLoadPaused( path ) } );
      }
      catch ( e )
      {
         console.warningln( "** " + path + ": " + e );
      }
   if ( list.length == 0 )
      return null;
   // Az aktív képhez tartozó, vagy ha nincs ilyen, a legutóbbi.
   let active = ImageWindow.activeWindow, hit = null;
   if ( active && !active.isNull )
      for ( let p of list )
         if ( p.data.fajlok.some( f => hkSamePath( active.filePath, f.fajl ) ) || Object.values( p.data.forras ).some( f => hkSamePath( active.filePath, f.filePath ) ) )
            hit = p;
   let found = hit || list[list.length - 1], data = found.data;
   let answer = ( new MessageBox( hkBoth( L( "<p>Van egy félbehagyott kidolgozás: <b>%1</b>, %2. lépés: %3 (%4). Folytatod?</p><p>Igen: folytatás a módosított képekkel.<br/>Nem: új kidolgozás, a félbehagyott megmarad.</p>",
                                             "<p>There is a paused processing: <b>%1</b>, step %2: %3 (%4). Continue it?</p><p>Yes: continue with the modified images.<br/>No: start a new one; the paused one is kept.</p>",
                                             data.baseId, data.szam, hkThaw( data.lepesNev ), data.mikor ) ),
                                  HK_TITLE, StdIcon.Question, StdButton.Yes, StdButton.No, StdButton.Cancel ) ).execute();
   if ( answer == StdButton.No )
      return null;
   if ( answer != StdButton.Yes )
      return false;

   let i = hkSteps.findIndex( s => s.nev.hu == data.lepes );
   if ( i < 0 )
      throw new Error( L( "Ebben a verzióban nincs ilyen lépés: %1", "This version has no such step: %1", hkThaw( data.lepesNev ) ) );
   let windows = data.fajlok.map( ( f, n ) => hkPausedWindow( f, "HK_folytatas" + n ) ), changed = [], stretched = false;
   windows.forEach( ( win, n ) => {
      let f = data.fajlok[n], key = Object.keys( data.kepek ).find( k => data.kepek[k] == n );
      if ( f.ujjlenyomat != null && hkSignature( win.mainView.image ) !== f.ujjlenyomat )
      {
         changed.push( ( hkRole( key ) || L( "_kep", "_image" ) ).toString().slice( 1 ) );
         stretched = stretched || data.linear && f.median < 0.10 && hkMeasure( win.mainView.image ).med > 0.10;
      }
   } );
   if ( stretched &&
        !hkAsk( L( "A félbehagyott kép még lineáris volt, most viszont nyújtottnak látszik. A script később maga is megnyújtja. Folytassam így is?",
                   "The paused image was still linear, but it now looks stretched. The script will stretch it later itself. Continue anyway?" ) ) )
      return false;
   let own = changed.length ? hkAskNote() : "";
   let note = changed.length ? L( "Itt megálltál, és kézzel módosítottál (%1). Ezt a részt a lista nem tudja megismételni.", "You paused here and modified images by hand (%1). This list cannot repeat that part.", changed.join( ", " ) )
                             : L( "Itt megálltál, a képeket nem módosítottad.", "You paused here and did not modify the images." );
   if ( own )
      note = L( "%1 Megjegyzésed: %2", "%1 Your note: %2", note, own );
   console.noteln( "<end><cbr>* " + L( "Folytatás a(z) %1. lépéstől. %2", "Continuing from step %1. %2", i + 1, note ) );
   let w = {}, sources = {}, lines = m => () => m[hkLang];
   for ( let k in data.kepek )
      w[k] = windows[data.kepek[k]];
   for ( let k in data.forras )
      sources[k] = { mainView: { id: data.forras[k].id }, filePath: data.forras[k].filePath, hasAstrometricSolution: false, keywords: [] };
   let state = hkStateFrom( w, data.adatok );
   state.linear = data.linear;
   state.log = data.log.map( hkThaw ).concat( [ note ] );
   state.rec = data.rec.map( e => ( { nev: hkThaw( e.nev ), v: hkThaw( e.v ), leiras: hkThaw( e.leiras ), javaslat: hkThaw( e.javaslat ),
                                      jegyzet: hkThaw( e.jegyzet ), kezi: e.kezi, sorszam: e.sorszam, meres: e.meres ? lines( e.meres ) : null } ) ).concat( [ { jegyzet: note, kezi: changed.length > 0 } ] );
   hkRecipe = data.recept || null;
   hkTemps = ( data.elozmeny || [] ).concat( [ found.path ] );
   return { path: found.path, i: i, baseId: data.baseId, src: hkSourceFrom( sources, i == 0 ? data.forras : {} ), state: state };
}

// A félbehagyott kidolgozás, ha a felhasználó folytatni akarja; null: új kidolgozás; false: kilépés.
function hkTryResume()
{
   let back = false;
   try
   {
      back = hkResume();
   }
   catch ( e )
   {
      hkError( L( "<p>A félbehagyott kidolgozást nem sikerült folytatni:</p><p>%1</p>", "<p>The paused processing could not be continued:</p><p>%1</p>", e ) );
   }
   if ( back === false )
      for ( let w of hkWindows.slice() )
         hkClose( w );
   return back;
}

// Megállás a főciklusból. Igaz, ha sikerült, és a script kiléphet.
function hkTryPause( state, i, src, baseId, back )
{
   try
   {
      if ( !hkPause( state, i, src, baseId ) )
         return false;
      hkForget( back );   // a korábbi megállás helyére ez lép
      return true;
   }
   catch ( e )
   {
      console.criticalln( "<end><cbr>*** " + e );
      hkError( L( "<p>Nem sikerült elmenteni a félbehagyott kidolgozást:</p><p>%1</p><p>A script ugyanennél a lépésnél folytatja.</p>",
                  "<p>The paused processing could not be saved:</p><p>%1</p><p>The script continues with the same step.</p>", e ) );
      return false;
   }
}

function hkForget( back )
{
   if ( back )
      hkRememberPaused( hkPausedList().filter( p => p != back.path ) );
}

// ---------------------------------------------------------------------------
// BETÖLTÖTT VÁLASZTÁSOK: egy korábbi txt alapján a script magától végigmegy a lépéseken
// ---------------------------------------------------------------------------

// Az éppen futó lista: { fajl, elemek: [ { lepes, szam, eredeti, nev } | { lepes, jegyzet } ], meddig }, vagy null.
// lepes és meddig: a lépés magyar neve; szam: a választás sorszáma, 0 = kihagyás; meddig: ettől a lépéstől kérdez.
var hkRecipe = null;

function hkStepIndex( nev )
{
   return hkSteps.findIndex( s => s.nev.hu == nev );
}

// Melyik lépés nevével kezdődik a szöveg ("lépés: változat")? { lepes, nev }, vagy null.
function hkSplitChoice( text )
{
   let best = null;
   for ( let s of hkSteps )
      for ( let n of [ s.nev.hu, s.nev.en ] )
         if ( text.indexOf( n + ":" ) == 0 && ( !best || n.length > best.n ) )
            best = { lepes: s.nev.hu, nev: text.substr( n.length + 1 ).trim(), n: n.length };
   return best;
}

// Ha a fájl UTF-8 bájtjai külön betűként jönnek vissza, összerakja őket.
function hkDecode( text )
{
   try
   {
      return decodeURIComponent( escape( text ) );
   }
   catch ( e )
   {
      return text;   // már jó
   }
}

// A választások listája a txt soraiból. A régi, számpárok nélküli listát is érti, ott a nevek döntenek.
function hkParseRecipe( text )
{
   let lines = hkDecode( String( text ) ).replace( /^\ufeff/, "" ).split( /\r\n|\r|\n/ ), pair = /^\s*(\d+)\s*=\s*(\d+|-)(?:\s+(.*?))?\s*$/;
   let pairs = lines.some( l => pair.test( l ) ), items = [], note = null, start = !pairs;
   let add = item => {
      if ( note != null )
         items.push( { lepes: item.lepes, jegyzet: note } );
      note = null;
      items.push( item );
   };
   for ( let l of lines )
   {
      let m = pair.exec( l );
      start = start || m != null || /^(Újrafuttatás|Rerun)/.test( l );
      if ( !start )
         continue;
      let n = /^\s*--\s+(.*)$/.exec( l );
      if ( n )
      {
         if ( pairs || /kézzel módosított|by hand/.test( n[1] ) )
            note = n[1];
         continue;
      }
      if ( pairs )
      {
         if ( !m )
            continue;
         let rest = m[3] || "", from = /\s*\[(\d+)\]$/.exec( rest );
         let c = hkSplitChoice( rest.replace( /\s*\[\d+\]$/, "" ) );
         // Név nélkül csak a lépés száma marad.
         let s = c ? c.lepes : hkSteps[m[1] - 1] ? hkSteps[m[1] - 1].nev.hu : null;
         if ( s != null )
            add( { lepes: s, szam: m[2] == "-" ? null : parseInt( m[2] ), eredeti: from ? parseInt( from[1] ) : null, nev: c ? c.nev : "" } );
         continue;
      }
      m = /^ ?[ *] {1,2}\d+\.\s+(.*)$/.exec( l );
      let c = m ? hkSplitChoice( m[1].replace( /\s+\[(javaslat|recommended): .*\]$/, "" ) ) : null;
      if ( c )
         add( { lepes: c.lepes, szam: /^(kihagyva|skipped)$/.test( c.nev ) ? 0 : null, eredeti: null, nev: c.nev } );
   }
   return items;
}

// Miért áll meg a betöltött lista ennél a lépésnél? A lépés ablaka kiírja; null, ha nem a lista miatt állt meg.
var hkStopReason = null;

function hkStopped( reason )
{
   hkStopReason = reason;
   return null;
}

function hkEscape( text )
{
   return String( text ).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" );
}

// "Guided Mono Processing" -> "Mono"; ez kerül a lista fájlnevébe.
function hkShortTitle( title )
{
   return title.replace( /^Guided /, "" ).replace( / Processing$/, "" ).replace( / /g, "" );
}

// Melyik másik scripttel készült a lista? Az első sorában áll. null: ezzel készült, vagy nem derül ki.
function hkForeignList( text )
{
   let m = /^\ufeff?\s*(Guided [A-Za-z ]+?) \d+\.\d+/.exec( hkDecode( String( text ) ) );
   return m && m[1] != HK_TITLE ? m[1] : null;
}

// Melyik változat felel meg a betöltött sornak? -1: egyik sem.
// Ha a számot nem írták át, a név dönt, mert a változatok sorszáma verziónként eltérhet.
function hkRecipeVariant( item, variants )
{
   if ( item.szam == null || item.szam === item.eredeti )
   {
      let byName = variants.findIndex( v => {
         let n = hkInBoth( () => String( v.nev ) );
         return n.hu == item.nev || n.en == item.nev;
      } );
      if ( byName >= 0 || item.nev != "" )
         return byName;
   }
   return item.szam >= 1 && item.szam <= variants.length ? item.szam - 1 : -1;
}

// A célpont típusa egy választáslistából; régebbi listában nincs ilyen sor.
function hkParseTarget( text )
{
   let m = /^ *(?:Célpont|Target): (.+?)\s*$/m.exec( hkDecode( String( text ) ) );
   let t = m ? HK_TARGETS.find( q => {
      let n = hkInBoth( () => String( q.nev ) );
      return n.hu == m[1] || n.en == m[1];
   } ) : null;
   return t ? t.id : null;
}

// A háttérpontok egy választáslistából: x/y a kép arányában, a * az ellenőrző pont jele.
function hkParsePoints( text )
{
   let m = /^ *(?:Háttérpontok|Background points): (.+?)\s*$/m.exec( hkDecode( String( text ) ) );
   if ( !m )
      return null;
   let out = { pont: [], proba: [] };
   for ( let t of m[1].split( /\s+/ ) )
   {
      let q = /^([01]\.\d+)\/([01]\.\d+)(\*?)$/.exec( t );
      if ( q && q[1] <= 1 && q[2] <= 1 )
         ( q[3] ? out.proba : out.pont ).push( { x: +q[1], y: +q[2] } );
   }
   return out.pont.length ? out : null;
}

// A számpárok, amelyekkel a feldolgozás később megismételhető.
function hkRecipeLines( state )
{
   let t = [ "", L( "Újrafuttatáshoz (lépés = választás). Ezt a fájlt a script induláskor be tudja tölteni. A második számot átírhatod; 0 = a lépés kihagyása.",
                    "Rerun data (step = choice). The script can load this file when it starts. You can change the second number; 0 = skip the step." ) ], points = null;
   for ( let e of state.rec )
      if ( e.jegyzet )
      {
         if ( e.kezi )
            t.push( "  -- " + e.jegyzet );
      }
      else
      {
         let i = hkSteps.findIndex( s => s.nev.hu == e.nev.hu ) + 1, n = ( i < 10 ? " " : "" ) + i;
         if ( hkPoints && hkPoints.pont.length && hkSteps.some( q => q.points && q.nev.hu == e.nev.hu ) )
            points = L( "Háttérpontok: %1", "Background points: %1", hkPoints.pont.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) ).concat( hkPoints.proba.map( p => p.x.toFixed( 4 ) + "/" + p.y.toFixed( 4 ) + "*" ) ).join( " " ) );
         t.push( "  " + n + " = " + ( e.v == null ? "0" : e.sorszam ? e.sorszam : "-" ) + "   " + e.nev + ": " + ( e.v == null ? L( "kihagyva", "skipped" ) : e.v ) + ( e.sorszam ? "  [" + e.sorszam + "]" : "" ) );
      }
   t.push( "", L( "Célpont: %1", "Target: %1", hkTargetName( hkTarget ) ) );
   if ( points )
      t.push( points );
   return t;
}

// Az induló ablak: új kidolgozás, vagy egy korábbi txt választásainak a betöltése.
class HKStartDialog extends Dialog
{
   constructor( src )
   {
      super();
      this.recipe = null;
      this.windowTitle = HK_TITLE + " " + HK_VERSION;
      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.setScaledMinWidth( 620 );
      this.info = new Label( this );
      this.info.useRichText = true;
      this.info.wordWrapping = true;
      this.info.setScaledMinWidth( 620 );
      this.untilLabel = new Label( this );
      this.until = new ComboBox( this );
      this.targetLabel = new Label( this );
      this.target = new ComboBox( this );
      this.langButtons = [ "hu", "en" ].map( lang => {
         let b = new PushButton( this );
         b.text = lang.toUpperCase();
         b.onClick = () => {
            hkSetLanguage( lang );
            this.refresh();
         };
         return b;
      } );
      this.loadButton = new PushButton( this );
      this.loadButton.onClick = () => {
         let d = new OpenFileDialog;
         d.caption = String( L( "Melyik választáslistát töltsem be?", "Which list of choices should be loaded?" ) );
         d.filters = [ [ String( L( "Szövegfájl", "Text file" ) ), "*.txt" ] ];
         if ( src.filePath )
            d.initialPath = File.extractDrive( src.filePath ) + File.extractDirectory( src.filePath );
         if ( d.execute() )
            this.load( String( d.filePath || d.fileName ) );
      };
      this.startButton = new PushButton( this );
      this.startButton.defaultButton = true;
      this.startButton.onClick = () => this.ok();
      this.cancelButton = new PushButton( this );
      this.cancelButton.onClick = () => this.cancel();

      let top = new HorizontalSizer, middle = new HorizontalSizer, bottom = new HorizontalSizer;
      top.spacing = middle.spacing = bottom.spacing = 8;
      top.addStretch();
      for ( let b of this.langButtons )
         top.add( b );
      let kind = new HorizontalSizer;
      kind.spacing = 8;
      kind.add( this.targetLabel );
      kind.add( this.target, 100 );
      middle.add( this.untilLabel );
      middle.add( this.until, 100 );
      bottom.add( this.loadButton );
      bottom.addStretch();
      bottom.add( this.startButton );
      bottom.add( this.cancelButton );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 12;
      this.sizer.spacing = 10;
      this.sizer.add( top );
      this.sizer.add( kind );
      this.sizer.add( this.head );
      this.sizer.add( this.info );
      this.sizer.add( middle );
      this.sizer.add( bottom );
      this.refresh();
      this.adjustToContents();
   }

   load( path )
   {
      try
      {
         let text = File.readTextFile( path ), items = hkParseRecipe( text ), other = hkForeignList( text );
         if ( !items.some( e => e.jegyzet === undefined ) )
            throw new Error( L( "Ebben a fájlban nem találok választásokat.", "No choices were found in this file." ) );
         if ( !other || hkAsk( L( "<p>Ez a lista nem ezzel a scripttel készült, hanem ezzel: <b>%1</b>.</p><p>Itt csak az azonos nevű lépések futnak le magától, a többinél a script megáll, és te döntesz.</p><p>Betöltsem mégis?</p>",
                                  "<p>This list was made with another script: <b>%1</b>.</p><p>Only the steps with the same name will run by themselves here; at the others the script stops and you decide.</p><p>Load it anyway?</p>", other ) ) )
         {
            this.recipe = { fajl: path, elemek: items, meddig: null, mas: other, pontok: hkParsePoints( text ) };
            // Régebbi listában nincs célpont, olyankor az marad, amit a felhasználó beállított.
            let kind = HK_TARGETS.findIndex( t => t.id == hkParseTarget( text ) );
            if ( kind >= 0 )
               this.target.currentItem = kind;
         }
      }
      catch ( e )
      {
         hkError( L( "<p>A választások listáját nem sikerült betölteni:</p><p>%1</p>", "<p>The list of choices could not be loaded:</p><p>%1</p>", e ) );
      }
      this.refresh();
      this.adjustToContents();
   }

   refresh()
   {
      let r = this.recipe;
      this.langButtons[0].enabled = hkLang != "hu";
      this.langButtons[1].enabled = hkLang != "en";
      this.head.text = String( L( "<p><b>Új kidolgozás</b><br/>Végigmehetsz a lépéseken magad, vagy betöltheted egy korábbi kidolgozás választásainak a txt-fájlját, és a script azokat magától lefuttatja.</p>",
                                  "<p><b>New processing</b><br/>You can go through the steps yourself, or load the txt file with the choices of an earlier processing, and the script runs them by itself.</p>" ) );
      let info = r ? L( "Betöltve: %1 (%2 választás)", "Loaded: %1 (%2 choices)", r.fajl.replace( /^.*[\/\\]/, "" ).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ), r.elemek.filter( e => e.jegyzet === undefined ).length )
                   : L( "Nincs betöltött lista.", "No list is loaded." );
      let foreign = r && r.mas ? L( "<p><b>Figyelem:</b> ez a lista a %1 scripttel készült.</p>", "<p><b>Warning:</b> this list was made with %1.</p>", r.mas ) : "";
      this.info.text = foreign + "<p>" + info + "</p>";
      this.untilLabel.text = String( L( "Meddig menjen magától?", "How far should it run by itself?" ) );
      hkSteps.forEach( ( s, i ) => {
         let text = String( i == 0 ? L( "A végéig", "To the end" ) : L( "Álljon meg itt: %1. %2", "Stop at: %1. %2", i + 1, s.nev ) );
         if ( this.filled )
            this.until.setItemText( i, text );
         else
            this.until.addItem( text );
      } );
      HK_TARGETS.forEach( ( t, i ) => {
         if ( this.filled )
            this.target.setItemText( i, String( t.nev ) );
         else
            this.target.addItem( String( t.nev ) );
      } );
      this.targetLabel.text = String( L( "Mi van a képen?", "What is in the image?" ) );
      this.target.toolTip = String( L( "Ettől függ, mit tekint a script háttérnek, és melyik változatot ajánlja. A képhez ez nem nyúl.", "This tells the script what to treat as background and which variants to recommend. It does not change the image." ) );
      this.filled = true;
      this.until.enabled = r != null;
      this.loadButton.text = String( L( "Választások betöltése...", "Load choices..." ) );
      this.startButton.text = String( L( "Indítás", "Start" ) );
      this.cancelButton.text = String( L( "Mégsem", "Cancel" ) );
   }

   // Nem lehet "result" a neve: az a PixInsight ablakainak saját tulajdonsága.
   chosenRecipe()
   {
      if ( this.recipe && this.until.currentItem > 0 )
         this.recipe.meddig = hkSteps[this.until.currentItem].nev.hu;
      return this.recipe;
   }
}

// Hamis, ha a felhasználó nem akarja elkezdeni.
function hkStart( src )
{
   let dialog = new HKStartDialog( src );
   if ( !dialog.execute() )
      return false;
   hkRecipe = dialog.chosenRecipe();
   hkTarget = HK_TARGETS[Math.max( 0, dialog.target.currentItem )].id;
   return true;
}

// Az i. lépés a betöltött lista alapján. null: ezt a lépést a felhasználó dönti el; "pause": meg kell állni;
// különben ugyanaz, mint a hkRunStep eredménye.
function hkReplay( i, state )
{
   hkStopReason = null;
   if ( !hkRecipe )
      return null;
   let step = hkSteps[i], until = hkRecipe.meddig == null ? -1 : hkStepIndex( hkRecipe.meddig );
   if ( until >= 0 && i >= until )
   {
      console.noteln( "<end><cbr>* " + L( "A betöltött választások idáig tartottak, innen te döntesz.", "The loaded choices were set to run up to this point; from here you decide." ) );
      hkRecipe = null;
      return hkStopped( L( "Az indításkor azt kérted, hogy a betöltött lista eddig a lépésig fusson. Innen te döntesz.", "At the start you asked for the loaded list to run up to this step. From here you decide." ) );
   }

   // Itt kézi módosítás volt, azt nem lehet megismételni.
   let n = hkRecipe.elemek.findIndex( e => e.lepes == step.nev.hu && e.jegyzet !== undefined );
   if ( n >= 0 )
   {
      let note = hkRecipe.elemek.splice( n, 1 )[0].jegyzet;
      if ( hkAsk( L( "<p>A betöltött kidolgozásban a(z) %1. lépés (%2) előtt kézzel módosítottál a képen:</p><p>%3</p><p>Megálljak most, hogy ezt újra megcsinálhasd? A folytatás után a lista onnan megy tovább.</p>",
                     "<p>In the loaded processing the image was modified by hand before step %1 (%2):</p><p>%3</p><p>Stop now so that you can do it again? After you continue, the list goes on from there.</p>", i + 1, step.nev, note ) ) )
         return "pause";
   }

   let item = hkRecipe.elemek.find( e => e.lepes == step.nev.hu && e.jegyzet === undefined );
   if ( !item )
   {
      console.warningln( "** " + L( "A betöltött listában nincs ilyen lépés, ezért itt te döntesz: %1", "The loaded list has no such step, so you decide here: %1", step.nev ) );
      return hkStopped( hkRecipe.mas
         ? L( "A betöltött lista a %1 scripttel készült, és abban nincs ilyen lépés. A választásod után a lista megy tovább.", "The loaded list was made with %1, which has no such step. After your choice the list goes on.", hkRecipe.mas )
         : L( "A betöltött listában nincs ilyen lépés, mert régebbi verzióval készült, vagy akkor ez a lépés nem futott le. A választásod után a lista megy tovább.", "The loaded list has no such step, because it was made with an older version or the step did not run at that time. After your choice the list goes on." ) );
   }
   if ( item.szam === 0 )
      return step.required || step.stretches ? null : { action: "skip" };
   try
   {
      console.show();
      console.noteln( "<end><cbr><br>* " + L( "%1/%2. lépés: %3 - a betöltött választás...", "Step %1 of %2: %3 - loaded choice...", i + 1, hkSteps.length, step.nev ) );
      console.flush();
      CoreApplication.processEvents();
      if ( step.points )
         hkEnsurePoints( state );
      let variants = step.variants( state );
      let k = hkRecipeVariant( item, variants );
      if ( k < 0 )
         throw new Error( L( "nincs ilyen változat: %1", "there is no such variant: %1", item.nev || item.szam ) );
      console.writeln( "<end><cbr>  " + variants[k].nev );
      console.flush();
      let start = Date.now(), picked = hkCompute( step, variants[k], state, state.win );
      console.noteln( "<end><cbr>* " + L( "Idő: %1 s", "Time: %1 s", ( ( Date.now() - start )/1000 ).toFixed( 1 ) ) );
      return hkNextState( step, state, picked, variants[k], k, null, null, true );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A betöltött választás itt nem futtatható, ezért te döntesz: %1", "The loaded choice cannot be run here, so you decide: %1", e ) );
      return hkStopped( L( "A listában lévő választás itt nem futtatható: %1. A választásod után a lista megy tovább.", "The choice in the list cannot be run here: %1. After your choice the list goes on.", hkEscape( e.message || e ) ) );
   }
}

// ---------------------------------------------------------------------------
// VEZÉRLÉS
// ---------------------------------------------------------------------------

// Egy állapot: { win, stars, stretch, linear, log, starsBack, starless }
function hkDiscard( candidate, keep )
{
   if ( candidate.win && candidate.win !== keep.win )
      hkClose( candidate.win );
   if ( candidate.stars && candidate.stars !== keep.stars )
      hkClose( candidate.stars );
}

function hkCompute( step, variant, state, source )
{
   let result = { win: hkClone( source, "HK_munka" ), stars: state.stars, stretch: state.stretch, late: state.late, dust: state.dust, broadband: state.broadband };
   try
   {
      variant.run( result.win, state, result );
   }
   catch ( e )
   {
      hkDiscard( result, state );
      throw e;
   }
   return result;
}

// Az a kivágat, amelyiken a sötét háttér és a fényes köd is rajta van.
function hkMixedCell( M, w, h )
{
   let N = M.N, best = -1, at = { x: 0.5, y: 0.5 };
   w = Math.min( 1, w );
   h = Math.min( 1, h );
   for ( let y = 0; y < N; ++y )
      for ( let x = 0; x < N; ++x )
      {
         let cx = Math.min( 1 - w/2, Math.max( w/2, ( x + 0.5 )/N ) ), cy = Math.min( 1 - h/2, Math.max( h/2, ( y + 0.5 )/N ) );
         let v = M.grid.filter( ( g, i ) => Math.abs( ( i % N + 0.5 )/N - cx ) <= w/2 && Math.abs( ( Math.floor( i/N ) + 0.5 )/N - cy ) <= h/2 );
         let range = v.length ? Math.max.apply( null, v ) - Math.min.apply( null, v ) : 0;
         if ( range > best )
         {
            best = range;
            at = { x: cx, y: cy };
         }
      }
   return at;
}

// A kivágat téglalapja képpontokban; c a közepe a kép arányában (0-1), a széleknél beljebb tolva.
function hkAreaRect( img, c )
{
   let w = Math.min( HK.probaSzelesseg, img.width ), h = Math.min( HK.probaMagassag, img.height );
   return { x: Math.round( Math.min( img.width - w,  Math.max( 0, c.x*img.width - w/2 ) ) ),
            y: Math.round( Math.min( img.height - h, Math.max( 0, c.y*img.height - h/2 ) ) ), w: w, h: h };
}

// A script által ajánlott hely: a kép fényes része, vagy ahol háttér és köd is van (mixed).
function hkAutoArea( img, step )
{
   let M = hkMeasure( img );
   return step.mixed ? hkMixedCell( M, HK.probaSzelesseg/img.width, HK.probaMagassag/img.height ) : hkBrightestCell( M );
}

function hkPreviewSource( state, area )
{
   let img = state.win.mainView.image, r = hkAreaRect( img, area );
   let win = hkClone( state.win, "HK_kivagat" );
   hkCrop( win, r.x, r.y, img.width - r.w - r.x, img.height - r.h - r.y );
   return win;
}

// A teljes kép kerettel; kattintásra vagy húzásra a keret odaugrik.
class HKAreaPanel extends HKPanel
{
   constructor( parent, bitmap, area )
   {
      super( parent, bitmap, { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {} } );
      this.area = area;
      this.setScaledMinSize( 400, 300 );
      let move = ( x, y ) => {
         let g = this.geometry(), limit = v => Math.min( 1, Math.max( 0, v ) );
         this.area = { x: limit( ( x - g.x )/g.w ), y: limit( ( y - g.y )/g.h ) };
         this.update();
      };
      this.onMouseWheel = () => {};
      this.onMousePress = ( x, y ) => {
         this.drag = true;
         move( x, y );
      };
      this.onMouseMove = ( x, y ) => {
         if ( this.drag )
            move( x, y );
      };
      this.onMouseRelease = () => {
         this.drag = false;
      };
      this.overlay = ( g, q ) => {
         let r = hkAreaRect( this.bitmap, this.area );
         g.pen = new Pen( 0xffffc000, 2 );
         let x0 = Math.round( q.x + r.x*q.s ), x1 = Math.round( q.x + ( r.x + r.w )*q.s );
         let y0 = Math.round( q.y + r.y*q.s ), y1 = Math.round( q.y + ( r.y + r.h )*q.s );
         g.drawLine( x0, y0, x1, y0 );
         g.drawLine( x1, y0, x1, y1 );
         g.drawLine( x1, y1, x0, y1 );
         g.drawLine( x0, y1, x0, y0 );
      };
   }
}

class HKAreaDialog extends Dialog
{
   constructor( i, bitmap, auto, area, canBack )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + ( i + 1 ) + "/" + hkSteps.length + ". " + hkSteps[i].nev;

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = String( L( "<p><b>%1/%2. lépés: %3 - melyik részen próbáljam ki?</b><br/>Ez a lépés lassú, ezért a változatok először csak a keretben lévő részen készülnek el. Kattints a képen arra a részre, amelyik érdekel, aztán indítsd a számolást.</p>",
                                  "<p><b>Step %1 of %2: %3 - which part should be used for the preview?</b><br/>This step is slow, so the variants are first computed only inside the frame. Click the part of the image you are interested in, then start.</p>",
                                  i + 1, hkSteps.length, hkSteps[i].nev ) );

      this.panel = new HKAreaPanel( this, bitmap, area || auto );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, enabled, f ) => {
         let b = new PushButton( this );
         b.text = String( text );
         b.enabled = enabled;
         b.onClick = f;
         buttons.add( b );
         return b;
      };
      let finish = action => () => {
         this.choice = { action: action, area: this.panel.area };
         this.ok();
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), canBack, finish( "back" ) );
      add( L( "Lépés kihagyása", "Skip this step" ), !hkSteps[i].required, finish( "skip" ) );
      add( L( "Ajánlott hely", "Suggested area" ), true, () => {
         this.panel.area = auto;
         this.panel.update();
      } );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), true, finish( "pause" ) );
      this.startButton = add( L( "Változatok számolása", "Compute the variants" ), true, finish( "start" ) );
      this.startButton.defaultButton = true;
      add( L( "Mégsem", "Cancel" ), true, () => this.cancel() );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( this.panel, 100 );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, [ this.panel ], bitmap );
   }
}

// Még a számolás előtt megkérdezi, a kép melyik része érdekel.
function hkPickArea( i, state, canBack, area )
{
   let step = hkSteps[i], win = state.win;
   let auto = hkAutoArea( state.win.mainView.image, step ), bitmap = hkRender( win, state.linear ), dialog;
   try
   {
      do
      {
         dialog = new HKAreaDialog( i, bitmap, auto, area, canBack );
         dialog.execute();
         area = dialog.panel.area;
         dialog.panel.dropCache();
      }
      while ( dialog.choice.action == "cancel" && !hkConfirmQuit() );
   }
   finally
   {
      bitmap.clear();
   }
   return dialog.choice;
}

// A teljes kép a háttérpontokkal. Kattintásra új pont kerül a képre, vagy a meglévő eltűnik.
class HKPointPanel extends HKPanel
{
   constructor( parent, bitmap, points, changed )
   {
      super( parent, bitmap, { zoom: 0, cx: 0.5, cy: 0.5, refresh: () => {} } );
      this.points = points;
      this.setScaledMinSize( 400, 300 );
      this.onMouseWheel = () => {};
      this.onMouseMove = () => {};
      this.onMouseRelease = () => {};
      this.onMousePress = ( x, y ) => {
         let g = this.geometry(), q = { x: ( x - g.x )/g.w, y: ( y - g.y )/g.h };
         if ( !( q.x > 0 && q.x < 1 && q.y > 0 && q.y < 1 ) )
            return;
         let away = p => Math.hypot( ( p.x - q.x )*g.w, ( p.y - q.y )*g.h ), near = this.points.pont.filter( p => away( p ) < 12 );
         if ( near.length )
         {
            // Ha itt köd van, a közeli ellenőrző pontok sem valók ide.
            near.sort( ( a, b ) => away( a ) - away( b ) );
            this.points.pont = this.points.pont.filter( p => p !== near[0] );
            this.points.proba = this.points.proba.filter( p => Math.hypot( p.x - near[0].x, p.y - near[0].y ) > 0.08 );
         }
         else
            this.points.pont = this.points.pont.concat( [ q ] );
         changed();
         this.update();
      };
      this.overlay = ( g, q ) => {
         g.pen = new Pen( 0xff00ff00, 2 );
         for ( let p of this.points.pont )
         {
            let x = Math.round( q.x + p.x*q.w ), y = Math.round( q.y + p.y*q.h ), cut = ( v, size ) => Math.min( size - 1, Math.max( 0, v ) );
            let x0 = cut( x - 6, this.width ), x1 = cut( x + 6, this.width ), y0 = cut( y - 6, this.height ), y1 = cut( y + 6, this.height );
            g.drawLine( x0, y0, x1, y0 );
            g.drawLine( x1, y0, x1, y1 );
            g.drawLine( x1, y1, x0, y1 );
            g.drawLine( x0, y1, x0, y0 );
         }
      };
   }
}

class HKPointDialog extends Dialog
{
   constructor( i, bitmap, points, auto, canBack, find )
   {
      super();
      this.choice = { action: "cancel" };
      this.userResizable = true;
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + ( i + 1 ) + "/" + hkSteps.length + ". " + hkSteps[i].nev;

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = String( L( "<p><b>%1/%2. lépés: %3 - hol van valódi háttér?</b><br/>A zöld négyzeteket a script tette oda, ahol szerinte nincs köd. Ezekhez igazodik a DBE, és ezek alapján ajánl a script. Kattints egy négyzetre, ha ködön vagy galaxison van: eltűnik. Kattints üres, sötét helyre, ha oda is kell pont. A sarkokba és a szélek mentén is legyen.%4</p>",
                                  "<p><b>Step %1 of %2: %3 - where is the real background?</b><br/>The script placed the green squares where it sees no nebulosity. DBE relies on them, and so does the recommendation. Click a square to remove it if it is on a nebula or galaxy. Click an empty dark spot to add one. There should be points in the corners and along the edges too.%4</p>",
                                  i + 1, hkSteps.length, hkSteps[i].nev,
                                  hkSteps.filter( s => s.points ).length > 1 ? L( " Ugyanezeket a pontokat használja a többi csatorna is, ezért egyiken se legyen ott köd.", " The other channels use the same points too, so there should be no nebulosity there in any of them." ) : "" ) );
      this.count = new Label( this );
      let show = () => {
         let n = this.panel.points.pont.length;
         this.count.text = String( n < HK.hatterpont.legalabb
            ? L( "Pontok száma: %1. Ez a DBE-hez kevés, legalább %2 kell; így csak a GradientCorrection változatai készülnek el.", "Points: %1. This is too few for DBE, which needs at least %2; only the GradientCorrection variants will be computed.", n, HK.hatterpont.legalabb )
            : L( "Pontok száma: %1", "Points: %1", n ) );
      };
      // A célpont itt is megváltoztatható; a pontok ilyenkor újra keresődnek.
      let kindLabel = new Label( this ), kindRow = new HorizontalSizer;
      kindLabel.text = String( L( "Mi van a képen?", "What is in the image?" ) );
      this.kind = new ComboBox( this );
      for ( let t of HK_TARGETS )
         this.kind.addItem( String( t.nev ) );
      this.kind.currentItem = Math.max( 0, HK_TARGETS.findIndex( t => t.id == hkTarget ) );
      this.kind.onItemSelected = k => {
         hkTarget = HK_TARGETS[k].id;
         auto = find();
         this.panel.points = copy( auto );
         show();
         this.panel.update();
      };
      kindRow.spacing = 8;
      kindRow.add( kindLabel );
      kindRow.add( this.kind );
      kindRow.addStretch();
      let copy = p => ( { pont: p.pont.slice(), proba: p.proba.slice(), w: p.w, h: p.h } );
      this.panel = new HKPointPanel( this, bitmap, copy( points ), show );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, enabled, f ) => {
         let b = new PushButton( this );
         b.text = String( text );
         b.enabled = enabled;
         b.onClick = f;
         buttons.add( b );
         return b;
      };
      let finish = action => () => {
         this.choice = { action: action };
         this.ok();
      };
      add( L( "Vissza az előző lépéshez", "Back to previous step" ), canBack, finish( "back" ) );
      add( L( "Lépés kihagyása", "Skip this step" ), !hkSteps[i].required, finish( "skip" ) );
      this.autoButton = add( L( "Automatikus pontok", "Automatic points" ), true, () => {
         this.panel.points = copy( auto );
         show();
         this.panel.update();
      } );
      this.clearButton = add( L( "Összes törlése", "Remove all" ), true, () => {
         this.panel.points = { pont: [], proba: [], w: points.w, h: points.h };
         show();
         this.panel.update();
      } );
      buttons.addStretch();
      add( L( "Megállás, később folytatom", "Pause, continue later" ), true, finish( "pause" ) );
      this.startButton = add( L( "Változatok számolása", "Compute the variants" ), true, finish( "start" ) );
      this.startButton.defaultButton = true;
      add( L( "Mégsem", "Cancel" ), true, () => this.cancel() );
      show();

      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
      this.sizer.add( kindRow );
      this.sizer.add( this.panel, 100 );
      this.sizer.add( this.count );
      this.sizer.add( buttons );
      this.adjustToContents();
      hkFitWindow( this, [ this.panel ], bitmap );
   }
}

// A háttér kiegyenlítése előtt megmutatja a háttérpontokat, és módosítani is lehet őket.
function hkPickPoints( i, state, canBack )
{
   let images = hkPointImages( state ), image = images[0];
   if ( hkPoints && hkPoints.kesz && hkPoints.w == image.width && hkPoints.h == image.height )
   {
      console.writeln( "<end><cbr>  " + L( "Az előző csatornánál elfogadott háttérpontok maradnak. A „Pontok módosítása” gombbal megváltoztathatod őket.", "The background points accepted for the previous channel are kept. You can change them with “Edit the points”." ) );
      return null;
   }
   let find = () => hkFindBackground( images, hkTarget ), auto = find();
   if ( hkRecipe && hkRecipe.pontok )
      hkPoints = Object.assign( { w: image.width, h: image.height }, hkRecipe.pontok );
   if ( !hkPoints || hkPoints.w != image.width || hkPoints.h != image.height )
      hkPoints = auto;
   console.writeln( "<end><cbr>  " + L( "Talált háttérpontok: %1, és %2 az ellenőrzéshez", "Background points found: %1, and %2 for checking", auto.pont.length, auto.proba.length ) );
   let bitmap = hkRender( hkPointWindow( state, hkSteps[i] ), true ), dialog;
   try
   {
      do
      {
         dialog = new HKPointDialog( i, bitmap, hkPoints, auto, canBack, find );
         dialog.execute();
         hkPoints = dialog.panel.points;
         auto = find();
         dialog.panel.dropCache();
      }
      while ( dialog.choice.action == "cancel" && !hkConfirmQuit() );
   }
   finally
   {
      bitmap.clear();
   }
   // Elfogadott pontoknál a többi csatorna nem kérdez újra.
   hkPoints.kesz = dialog.choice.action == "start";
   return dialog.choice;
}

function hkApplicable( step, state )
{
   return ( !step.needsStars || state.stars != null ) && ( !step.when || step.when( state ) );
}

// Az állapot a választás után. suggested: a javasolt változat neve, ha mást választott a felhasználó.
function hkNextState( step, state, picked, variant, index, suggested, figures, loaded )
{
   return { action: "next", state: {
      win: picked.win,
      stars: picked.stars,
      stretch: picked.stretch,
      late: picked.late,
      dust: picked.dust,
      broadband: picked.broadband,
      linear: state.linear && !step.stretches,
      starless: step.needsStars ? state.win : null,
      starsBack: !!step.needsStars,
      log: state.log.concat( [ suggested == null && !loaded
                               ? L( "%1: %2 (javasolt)", "%1: %2 (recommended)", step.nev, variant.nev )
                               : L( "%1: %2", "%1: %2", step.nev, variant.nev ) ] ),
      rec: state.rec.concat( [ { nev: step.nev, v: variant.nev, sorszam: index + 1, leiras: variant.leiras, meres: figures, javaslat: suggested } ] )
   } };
}

// area: a kivágat közepe a kép arányában; csak a kivágaton próbáló lépéseknél kell.
function hkRunStep( i, state, canBack, area )
{
   let step = hkSteps[i];
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "%1/%2. lépés: %3 - változatok számolása...", "Step %1 of %2: %3 - computing variants...", i + 1, hkSteps.length, step.nev ) );
   console.flush();
   CoreApplication.processEvents();

   let started = Date.now(), before = Object.assign( {}, hkTime );
   let M = hkMeasure( state.win.mainView.image );
   let variants = step.variants( state );
   let suggestion = null, figures = null, usable = [];

   let source = state.win, results = [], bitmaps = [], choice, picked = null;
   try
   {
      if ( step.crop )
         source = hkPreviewSource( state, area );
      // Közös megjelenítési nyújtás, hogy a változatok összehasonlíthatók legyenek.
      let shared = ( state.linear && !step.ownStretch ) ? hkStretchParams( state.win.mainView.image, 0.20 ) : null;
      for ( let v of variants )
      {
         console.writeln( "<end><cbr>  " + v.nev );
         console.flush();
         CoreApplication.processEvents();
         let r;
         try
         {
            r = hkCompute( step, v, state, source );
         }
         catch ( e )
         {
            if ( !v.optional )
               throw e;
            console.warningln( "** " + L( "Ez a változat kimarad: %1 - %2", "This variant is left out: %1 - %2", v.nev, e ) );
            continue;
         }
         usable.push( v );
         results.push( r );
         bitmaps.push( hkRender( r.win, state.linear && !step.stretches, shared ) );
      }

      variants = usable;
      suggestion = step.suggest( M, state, variants, results );
      suggestion.index = Math.min( suggestion.index, variants.length - 1 );
      figures = hkPrintFigures( () => hkJoinFigures( step.meres ? step.meres( variants, results ) : null, step.adat ? hkFigures( step.adat, variants.map( v => v.nev ), [ { cim: "", images: results.map( r => r.win.mainView.image ) } ],
                                                                 { M: M, image: state.win.mainView.image, base: state.win.mainView.image } ) : null ) );

      // Mire ment el az idő? Ebből látszik, ha egy lépés lassú.
      let sec = ms => ( ms/1000 ).toFixed( 1 ), all = Date.now() - started, run = hkTime.run - before.run, meas = hkTime.measure - before.measure, copy = hkTime.copy - before.copy;
      console.noteln( "<end><cbr>* " + L( "Idő: %1 s (folyamatok: %2 s, mérések: %3 s, képmásolás: %5 s, egyéb: %4 s)", "Time: %1 s (processes: %2 s, measurements: %3 s, copying images: %5 s, other: %4 s)",
                                          sec( all ), sec( run ), sec( meas ), sec( Math.max( 0, all - run - meas - copy ) ), sec( copy ) ) );

      let next = null;
      for ( let j = i + 1; j < hkSteps.length && next == null; ++j )
         if ( hkApplicable( hkSteps[j], results[suggestion.index] ) )
            next = hkSteps[j].nev;

      let dialog;
      do
      {
      dialog = new HKDialog( { szam: i + 1, osszes: hkSteps.length, step: step, bitmaps: bitmaps,
                                   variants: variants, suggestion: suggestion, next: next, canBack: canBack } );
      dialog.execute();
      choice = dialog.choice;
      for ( let p of dialog.panels )
         p.dropCache();
      }
      while ( choice.action == "cancel" && !hkConfirmQuit() );   // meggondolta magát: ugyanaz az ablak jön vissza

      if ( choice.action == "pick" )
      {
         if ( step.crop )
         {
            console.writeln( "<end><cbr>  " + L( "A kiválasztott változat a teljes képen: %1", "Applying your choice to the full image: %1", variants[choice.index].nev ) );
            console.flush();
            CoreApplication.processEvents();
            picked = hkCompute( step, variants[choice.index], state, state.win );
         }
         else
            picked = results[choice.index];
      }
   }
   finally
   {
      for ( let b of bitmaps )
         b.clear();
      for ( let r of results )
         if ( r !== picked )
            hkDiscard( r, state );
      if ( source !== state.win )
         hkClose( source );
   }

   if ( picked == null )
      return { action: choice.action };

   return hkNextState( step, state, picked, variants[choice.index], choice.index, suggestion.index == choice.index ? null : variants[suggestion.index].nev, figures );
}

function hkShow( win, id )
{
   let i = hkWindows.indexOf( win );
   if ( i >= 0 )
      hkWindows.splice( i, 1 );   // innentől a felhasználóé, nem zárjuk be
   while ( !ImageWindow.windowById( id ).isNull )
      id += "_";
   win.mainView.id = id;
   win.show();
   if ( typeof win.zoomToFit == "function" )
      win.zoomToFit();
}

// A választások szöveges naplója, hogy később megismételhető legyen a feldolgozás.
function hkReport( state, src, result )
{
   let two = n => ( n < 10 ? "0" : "" ) + n, d = new Date;
   let t = [ HK_TITLE + " " + HK_VERSION, HK_LINK, "",
             L( "Dátum: %1", "Date: %1", d.getFullYear() + "-" + two( d.getMonth() + 1 ) + "-" + two( d.getDate() ) + " " + two( d.getHours() ) + ":" + two( d.getMinutes() ) ),
             L( "Kész kép: %1", "Result: %1", result ), L( "Felhasznált kép: %1", "Image used: %1", src.mainView.id + ( src.filePath ? "  (" + String( src.filePath ).replace( /^.*[\/\\]/, "" ) + ")" : "" ) ) ];
   t.push( "", L( "Választások (a * jelnél mást választottál, mint a javaslat):", "Choices (* marks where you chose something other than the recommendation):" ) );
   state.rec.forEach( e => {
      if ( e.jegyzet )
         return t.push( "  -- " + e.jegyzet );
      let count = hkSteps.findIndex( q => q.nev.hu == e.nev.hu ) + 1, n = ( count < 10 ? " " : "" ) + count + ". ";
      if ( e.v == null )
         return t.push( "  " + n + e.nev + ": " + L( "kihagyva", "skipped" ) );
      t.push( ( e.javaslat == null ? "  " : "* " ) + n + e.nev + ": " + e.v + ( e.javaslat == null ? "" : "  [" + L( "javaslat: %1", "recommended: %1", e.javaslat ) + "]" ) );
      if ( e.leiras && String( e.leiras ) != "" )
         t.push( "        " + e.leiras );
      if ( e.meres )
         for ( let line of e.meres() )
            t.push( "          " + line );
   } );
   return t.concat( hkRecipeLines( state ) ).map( String );
}

// UTF-8 szövegfájl. A kiírás után a méretből látszik, jó kódolással ment-e ki; ha nem, bájtonként írja újra.
function hkWriteText( path, lines )
{
   let bytes = unescape( encodeURIComponent( lines.join( "\n" ) + "\n" ) );
   let write = list => {
      let f = new File;
      f.createForWriting( path );
      try
      {
         for ( let s of list )
            f.outTextLn( s );
      }
      finally
      {
         f.close();
      }
   };
   write( lines );
   let size = -1;
   try
   {
      size = new FileInfo( path ).size;
   }
   catch ( e )
   {
      // nem ellenőrizhető
   }
   // A sorvég rendszerenként egy vagy két bájt.
   if ( size > 0 && size != bytes.length && size != bytes.length + lines.length )
      write( bytes.replace( /\n$/, "" ).split( "\n" ) );
}

// Az eredeti kép mappájába menti a naplót; ha ott nem lehet, megkérdezi, hová kerüljön. A fájl útvonala, vagy null.
function hkSaveReport( lines, src, baseId )
{
   let two = n => ( n < 10 ? "0" : "" ) + n, d = new Date;
   let name = baseId + "_" + hkShortTitle( HK_TITLE ) + L( "_valasztasok_", "_choices_" ) + d.getFullYear() + two( d.getMonth() + 1 ) + two( d.getDate() ) + "_" + two( d.getHours() ) + two( d.getMinutes() ) + two( d.getSeconds() ) + ".txt";
   let file = src.filePath;
   if ( file )
      try
      {
         let dir = File.extractDrive( file ) + File.extractDirectory( file );
         let path = dir + ( /[\/\\]$/.test( dir ) ? "" : "/" ) + name;
         hkWriteText( path, lines );
         return path;
      }
      catch ( e )
      {
         console.warningln( "** " + e );
      }
   try
   {
      let s = new SaveFileDialog;
      s.caption = String( L( "Hová mentsem a választásaid listáját?", "Where should the list of your choices be saved?" ) );
      s.filters = [ [ String( L( "Szövegfájl", "Text file" ) ), "*.txt" ] ];
      s.initialPath = name;
      if ( s.execute() )
      {
         hkWriteText( s.filePath, lines );
         return s.filePath;
      }
   }
   catch ( e )
   {
      console.warningln( "** " + e );
   }
   return null;
}

// A kész képek sem asztrometriai megoldást, sem FITS-kulcsszavakat nem kapnak: ezek visszaírása a végén
// lefagyaszthatja a PixInsightot. Az asztrometriát az ImageSolver bármikor pótolja.
function hkFinish( state, baseId, src )
{
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "Kész. A választásaid:", "Done. Your choices:" ) );
   for ( let line of state.log )
      console.writeln( "  - " + line );

   let extra = "";
   if ( state.linear )
      extra += "<p>" + L( "A kép még lineáris, ezért sötétnek látszik. Megnézéséhez használd az STF automatikus nyújtását.", "The image is still linear, so it looks dark. Use the STF auto stretch to view it." ) + "</p>";
   if ( state.stars && !state.starsBack )
      extra += "<p>" + L( "A csillagokat még nem tettük vissza, ezek külön képen vannak.", "The stars have not been put back; they are in a separate image." ) + "</p>";
   if ( state.starless )
      hkShow( state.starless, baseId + L( "_csillagtalan", "_starless" ) );
   if ( state.stars )
      hkShow( state.stars, baseId + L( "_csillagok", "_stars" ) );
   hkShow( state.win, baseId + L( "_kidolgozott", "_processed" ) );
   state.win.bringToFront();
   let report = hkSaveReport( hkReport( state, src, state.win.mainView.id ), src, baseId );
   if ( report )
      console.noteln( "<end><cbr>* " + L( "A választásaid ide kerültek: %1", "Your choices were saved to: %1", report ) );
   extra += "<p>" + ( report ? L( "A választásaid listája: %1", "List of your choices: %1", report )
                             : L( "A választásaid listája nem készült el, de a konzolon olvasható.", "The list of your choices was not saved, but you can read it in the console." ) ) + "</p>";
   ( new MessageBox( "<p>" + L( "Elkészült: <b>%1</b>", "Finished: <b>%1</b>", state.win.mainView.id ) + "</p>" + extra +
                     "<p>" + L( "Még nincs elmentve; a File menüben mentheted. Az eredeti kép változatlan.", "It is not saved yet; save it from the File menu. The original image is unchanged." ) + "</p>",
                     HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
}

// Amíg a felhasználó nem választott nyelvet, a hibaüzenet mindkét nyelven megjelenik.
function hkBoth( text )
{
   if ( hkLangChosen || !( text instanceof HKText ) )
      return String( text );
   let saved = hkLang;
   try
   {
      return [ "hu", "en" ].map( l => {
         hkLang = l;
         return "<p>" + text + "</p>";
      } ).join( "" );
   }
   finally
   {
      hkLang = saved;
   }
}

function hkError( text )
{
   ( new MessageBox( hkBoth( text ), HK_TITLE, StdIcon.Error, StdButton.Ok ) ).execute();
}

function hkAsk( text )
{
   return ( new MessageBox( hkBoth( text ), HK_TITLE, StdIcon.Question, StdButton.Yes, StdButton.No ) ).execute() == StdButton.Yes;
}

// Luminancia vagy színes (R, G, B) szűrő a fejléc szerint.
function hkIsBroadband( win )
{
   return win.keywords.some( k => String( k.name ).trim().toUpperCase() == "FILTER" &&
                                  /^(l|lum\w*|clear|r|g|b|red|green|blue|l-?pro|uv.?ir.*)$/i.test( String( k.value ).replace( /'/g, "" ).trim() ) );
}

function hkConfirmQuit()
{
   return hkAsk( L( "Biztosan kilépsz? Az eddigi választásaid elvesznek, az eredeti kép változatlan marad.", "Do you really want to quit? Your choices so far will be lost; the original image stays unchanged." ) );
}

function hkMain()
{
   CoreApplication.ensureMinimumVersion( 1, 9, 4 );
   hkLoadLanguage();

   let missing = [];
   for ( let t of [ [ "BlurXTerminator", () => new BlurXTerminator ],
                    [ "NoiseXTerminator", () => new NoiseXTerminator ],
                    [ "StarXTerminator", () => new StarXTerminator ] ] )
      try
      {
         t[1]();
      }
      catch ( e )
      {
         missing.push( t[0] );
      }
   if ( missing.length > 0 )
      return hkError( L( "Nem találom ezt a kiegészítőt: %1", "Cannot find this add-on: %1", missing.join( ", " ) ) );

   let back = hkTryResume(), src;
   if ( back === false )
      return;
   if ( back )
      src = back.src;
   else
   {
      src = ImageWindow.activeWindow;
      if ( !src || src.isNull )
         return hkError( L( "Nincs megnyitott kép. Nyisd meg a mono mastert, és indítsd újra a scriptet.", "No image is open. Open the mono master and start the script again." ) );
      if ( src.mainView.image.numberOfChannels != 1 )
         return hkError( L( "Ez színes kép. A script egyetlen mono képpel dolgozik, például H-alfa, OIII, SII vagy luminancia.", "This is a color image. The script works with a single mono image, such as H-alpha, OIII, SII or luminance." ) );
      if ( src.mainView.image.median() > 0.10 &&
           !hkAsk( L( "Ez a kép már nyújtottnak látszik, a script viszont lineáris képre készült. Folytassam így is?", "This image already looks stretched, but the script is made for linear images. Continue anyway?" ) ) )
         return;
   }

   if ( !back )
   {
      hkRecipe = null;
      hkPoints = null;
      hkTarget = "auto";
      hkTemps = [];
      if ( !hkStart( hkFolderSource( src ) ) )
         return;
   }

   let baseId = back ? back.baseId : src.mainView.id;
   let history = [];   // { i, state } - ide lehet visszalépni
   try
   {
      let state = back ? back.state : { win: hkClone( src, "HK_munka" ), stars: null, stretch: null, dust: false, broadband: hkIsBroadband( src ),
                    linear: true, log: [], rec: [], starless: null, starsBack: false };
      if ( !back && hkRecipe )
      {
         let note = L( "Betöltött választások: %1", "Loaded choices: %1", hkRecipe.fajl.replace( /^.*[\/\\]/, "" ) );
         state.log.push( note );
         state.rec.push( { jegyzet: note } );
      }
      let i = back ? back.i : 0, area = null;   // a kiválasztott hely a következő ilyen lépésnél is megmarad
      while ( i < hkSteps.length )
      {
         if ( !hkApplicable( hkSteps[i], state ) )
         {
            ++i;
            continue;
         }
         let r;
         try
         {
            let auto = hkReplay( i, state );
            if ( auto == "pause" )
               r = { action: "pause" };
            else if ( auto )
               r = auto;
            else
               r = hkSteps[i].crop ? hkPickArea( i, state, history.length > 0, area ) : hkSteps[i].points ? hkPickPoints( i, state, history.length > 0 ) : null;
            if ( r && r.area )
               area = r.area;
            if ( !r || r.action == "start" )
               r = hkRunStep( i, state, history.length > 0, area );
         }
         catch ( e )
         {
            console.criticalln( "<end><cbr>*** " + hkSteps[i].nev + ": " + e );
            // A nyújtás nélkül a későbbi lépéseknek nincs értelme.
            if ( hkSteps[i].stretches ||
                 !hkAsk( L( "<p>Hiba ennél a lépésnél: %1</p><p>%2</p><p>Kihagyjam, és menjek tovább?</p>",
                            "<p>Error in this step: %1</p><p>%2</p><p>Skip it and continue?</p>", hkSteps[i].nev, e ) ) )
               throw e;
            r = { action: "skip" };
         }

         if ( r.action == "area" )
         {
            if ( hkSteps[i].points && hkPoints )
               hkPoints.kesz = false;   // a pontok ablaka újra megjelenik
            continue;   // ugyanez a lépés újra, másik hellyel vagy pontokkal
         }
         if ( r.action == "next" )
         {
            history.push( { i: i, state: state } );
            state = r.state;
            ++i;
         }
         else if ( r.action == "skip" )
         {
            history.push( { i: i, state: state } );
            state = Object.assign( {}, state, { log: state.log.concat( [ L( "%1: kihagyva", "%1: skipped", hkSteps[i].nev ) ] ),
                                                rec: state.rec.concat( [ { nev: hkSteps[i].nev, v: null } ] ) } );
            ++i;
         }
         else if ( r.action == "back" )
         {
            hkRecipe = null;   // aki visszalép, maga akar dönteni
            let h = history.pop();
            hkDiscard( state, h.state );
            state = h.state;
            i = h.i;
            if ( hkSteps[i].points && hkPoints )
               hkPoints.kesz = false;
         }
         else if ( r.action == "stop" )
            break;
         else if ( r.action == "pause" )
         {
            if ( hkTryPause( state, i, src, baseId, back ) )
               return;
         }
         else   // Mégsem, vagy bezárt ablak; a kérdésre már igennel felelt
            return;
      }
      hkFinish( state, baseId, src );
      hkForget( back );
      hkCleanPause();
   }
   catch ( e )
   {
      console.criticalln( "<end><cbr>*** " + e );
      hkError( L( "<p>A script leállt:</p><p>%1</p><p>Az eredeti kép változatlan.</p>",
                  "<p>The script stopped:</p><p>%1</p><p>The original image is unchanged.</p>", e ) );
   }
   finally
   {
      for ( let w of hkWindows.slice() )
         hkClose( w );
   }
}

hkMain();
