// ============================================================================
// GuidedOSCProcessing.js - kérdezve vezetett kidolgozás színes (OSC) kamera képeihez
//
// Minden lépésnél két-három változatot számol ki, egymás mellett mutatja őket,
// megjelöli, melyiket javasolja és miért, majd a választásoddal megy tovább.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb, BlurXTerminator, NoiseXTerminator,
// StarXTerminator. Bemenet: egy lineáris (még nem nyújtott) színes kép.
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

#feature-id    GuidedOSCProcessing : Utilities > Guided Processing > Guided OSC Processing
#feature-info  Guided step-by-step processing of a linear one-shot-color (OSC) image with side-by-side variants (user interface in Hungarian and English).

var HK_TITLE   = "Guided OSC Processing";
var HK_VERSION = "1.11";

// ---------------------------------------------------------------------------
// NYELV / LANGUAGE
// ---------------------------------------------------------------------------

// Közös a mono scripttel, így a nyelvet csak egyszer kell kiválasztani.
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
   hdr:      [ 8, 6 ],               // HDRMultiscaleTransform rétegszám: több réteg = enyhébb hatás
   por:      [ 0.50, 1.00 ],         // porfelhők kiemelése: 1 = teljes, 0,5 = fele annyi
   lhe:      [ 0.25, 0.50 ],         // LocalHistogramEqualization mértéke
   vegsoZaj: [ 0.10, 0.35, 0.70 ],   // zajszűrés a nyújtott képen
   zold:     [ 0.50, 1.00 ],         // SCNR mértéke
   szin:     [ 0.58, 0.68 ],         // telítettség: a görbe közepe (0,50) ide emelkedik
   // SPCC: szűrők neve a PixInsight szűrő-adatbázisában (R, G, B)
   spccSzurok: [ "Sony Color Sensor R-UVIRcut", "Sony Color Sensor G-UVIRcut", "Sony Color Sensor B-UVIRcut" ],
   spccSNR:  [ 40, 10, 0 ],          // SPCC: ha kevés a csillag, egyre kisebb jel-zaj küszöbbel újrapróbálja
   spccSzoras: 0.5,                  // SPCC: ennél nagyobb szórású illesztést nem fogad el
   dualband: 7,                      // kétsávos szűrő sávszélessége nanométerben
   csillag:  [ 25, 10, 5, 2.5 ]      // nagyobb szám = visszafogottabb csillagok
};

// ---------------------------------------------------------------------------
// ABLAKOK
// ---------------------------------------------------------------------------

var hkWindows = [];   // a script saját, rejtett ablakai

function hkExecute( P, win )
{
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   let ok;
   try
   {
      ok = P.executeOn( win.mainView, false );
   }
   finally
   {
      win.mainView.endProcess();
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

function hkClone( src, id )
{
   let img = src.mainView.image;
   let win = new ImageWindow( img.width, img.height, 3, 32, true, true, id );
   hkWindows.push( win );
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   win.mainView.image.assign( img );
   win.keywords = src.keywords;
   win.mainView.endProcess();
   try
   {
      if ( src.hasAstrometricSolution )
         win.copyAstrometricSolution( src );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "Az asztrometriai megoldást nem sikerült átvinni: %1", "Could not copy the astrometric solution: %1", e ) );
   }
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

// Mérés a három csatorna átlagán, a csatornák háttérszintje külön is megvan.
function hkMeasure( image )
{
   let W = image.width, H = image.height;
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) );
   let N = 8;   // 8x8 mezős rács
   let cells = [];
   for ( let i = 0; i < N*N; ++i )
      cells.push( [] );
   let all = [], pairs = [], ch = [ [], [], [] ], G = 16, tiles = [];
   for ( let i = 0; i < G*G; ++i )
      tiles.push( [ [], [], [] ] );
   let mean = ( x, y ) => ( image.sample( x, y, 0 ) + image.sample( x, y, 1 ) + image.sample( x, y, 2 ) )/3;
   for ( let y = Math.floor( step/2 ); y < H; y += step )
      for ( let x = Math.floor( step/2 ); x < W - 4; x += step )
      {
         let c = [ 0, 1, 2 ].map( k => image.sample( x, y, k ) );
         let v = ( c[0] + c[1] + c[2] )/3;
         let d = Math.abs( v - mean( x + 4, y ) );
         for ( let k = 0; k < 3; ++k )
            ch[k].push( c[k] );
         let tile = tiles[ Math.floor( y*G/H )*G + Math.floor( x*G/W ) ];
         for ( let k = 0; k < 3; ++k )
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
   // Zöldes mezők aránya semleges háttérhez képest. Mezőnkénti mediánból, így a zaj nem számít zöldnek.
   let green = tiles.filter( t => {
      let v = t.map( ( c, k ) => hkQuantile( hkSort( c ), 0.5 ) - channels[k] );
      return v[1] - Math.max( v[0], v[2] ) > 0.5*noise;
   } ).length/tiles.length;
   return {
      med: med,
      mad: 1.4826*hkQuantile( hkSort( all.map( v => Math.abs( v - med ) ) ), 0.5 ),
      channels: channels,
      green: green,
      p001: hkQuantile( all, 0.001 ),
      p99: hkQuantile( all, 0.99 ),
      p05: hkQuantile( all, 0.05 ),
      p95: hkQuantile( all, 0.95 ),
      p995: hkQuantile( all, 0.995 ),
      noise: noise,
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
   test( ( t, d ) => image.sample( d, t, 1 ),         H, W );
   test( ( t, d ) => image.sample( W - 1 - d, t, 1 ), H, W );
   test( ( t, d ) => image.sample( t, d, 1 ),         W, H );
   test( ( t, d ) => image.sample( t, H - 1 - d, 1 ), W, H );
   return worst;
}

// ---------------------------------------------------------------------------
// NYÚJTÁS
// ---------------------------------------------------------------------------

// A három csatorna ugyanazt a középtónust kapja, így a színek aránya megmarad;
// a feketepont csatornánként úgy tolódik el, hogy a háttér semleges legyen.
function hkNeutral( M, c0, m )
{
   return { c0: M.channels.map( c => Math.min( 0.99, Math.max( 0, c0 + c - M.med ) ) ),
            m: Math.min( 0.5, Math.max( 1.0e-6, m ) ) };
}

function hkStretchParams( M, target )
{
   let c0 = Math.min( Math.max( M.med - 2.8*M.mad, 0 ), 1 );
   return hkNeutral( M, c0, Math.mtf( target, Math.max( M.med - c0, 1.0e-7 ) ) );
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
   return hkNeutral( M, c0, Math.mtf( target[0], x ) );
}

function hkApplyStretch( win, s )
{
   let P = new HistogramTransformation;
   P.H = [ // árnyék, középtónus, csúcsfény, tartomány (R, G, B, RGB/K)
      [ s.c0[0], s.m, 1, 0, 1 ],
      [ s.c0[1], s.m, 1, 0, 1 ],
      [ s.c0[2], s.m, 1, 0, 1 ],
      [ 0, 0.5, 1, 0, 1 ]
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
      hkApplyStretch( tmp, stretch || hkStretchParams( hkMeasure( tmp.mainView.image ), 0.20 ) );
      return tmp.mainView.image.render();
   }
   finally
   {
      hkClose( tmp );
   }
}

// ---------------------------------------------------------------------------
// LÉPÉSEK
//
// variants( state ) -> [ { nev, leiras, run( win, state ) } ]
// suggest( M, state ) -> { index, miert }
// ---------------------------------------------------------------------------

function hkNoop() {}

var hkSteps = [
// A vágás egyes PixInsight-verziókban törli az asztrometriai megoldást, ezért a
// színkalibráció az első.
{
   nev: L( "Színkalibráció", "Color calibration" ),
   mit: L( "Beállítja a helyes színarányokat. A csillagokból mér, ezért a leválasztásuk előtt kell futnia.", "Sets the correct color balance. It measures the stars, so it has to run before they are removed." ),
   ownStretch: true,
   variants: state => [
      { kulcs: "nincs", nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a kamera színegyensúlya.", "Keeps the camera color balance." ), run: hkNoop }
   ].concat( state.win.hasAstrometricSolution ? [
      { kulcs: "spcc", optional: true, nev: L( "SPCC, szélessávú", "SPCC, broadband" ), leiras: L( "Szűrő nélkül vagy UV/IR-szűrővel készült képhez.", "For images taken without a filter or with a UV/IR cut filter." ),
        run: function( win ) { this.sigma = hkSPCC( win, false ); } },
      { kulcs: "dual", optional: true, nev: L( "SPCC, kétsávos", "SPCC, dual-band" ), leiras: L( "H-alfa + OIII szűrőhöz, például L-eXtreme.", "For H-alpha + OIII filters such as the L-eXtreme." ),
        run: function( win, state, result ) { this.sigma = hkSPCC( win, true ); result.dualband = true; } }
   ] : [] ).concat( [
      { kulcs: "egyszeru", optional: true, nev: L( "Egyszerű", "Simple" ), leiras: L( "ColorCalibration, a kép csillagai adják a fehéret.", "ColorCalibration, using the stars in the image as white." ),
        run: win => hkSimpleColor( win ) }
   ] ),
   suggest: ( M, state, variants ) => {
      let find = k => variants.findIndex( v => v.kulcs == k );
      let dual = hkIsDualband( state.win );
      if ( dual && find( "dual" ) >= 0 )
         return { index: find( "dual" ), miert: L( "a fejléc szerint kétsávos szűrővel készült a kép", "according to the header the image was taken with a dual-band filter" ) };
      // Ugyanazokra a csillagokra illesztünk: amelyik modell szórása sokkal kisebb, az írja le jobban a szűrőt.
      let a = variants[find( "spcc" )], b = variants[find( "dual" )];
      if ( a && b && a.sigma != null && b.sigma != null && b.sigma < 0.6*a.sigma )
         return { index: find( "dual" ), miert: L( "a csillagok színe sokkal jobban illik kétsávos szűrőhöz (szórás: %1, a szélessávúnál %2). Ha biztosan szélessávú szűrővel készült, válaszd azt", "the star colors fit a dual-band filter much better (scatter: %1, broadband: %2). If you are sure a broadband filter was used, choose that one", b.sigma.toFixed( 2 ), a.sigma.toFixed( 2 ) ) };
      if ( !dual && find( "spcc" ) >= 0 )
         return { index: find( "spcc" ), miert: L( "ez a legpontosabb. Ha kétsávos szűrőt használtál, válaszd a kétsávosat", "it is the most accurate. If you used a dual-band filter, choose the dual-band one" ) };
      if ( find( "egyszeru" ) >= 0 )
         return { index: find( "egyszeru" ), miert: state.win.hasAstrometricSolution
            ? L( "a katalógus csillagai nem illeszkednek a képre, ezért az SPCC nem használható. Futtasd le újra az ImageSolver scriptet ezen a képen, és próbáld újra", "the catalog stars do not match the image, so SPCC cannot be used. Run the ImageSolver script on this image again, then retry" )
            : L( "a képnek nincs asztrometriai megoldása. A pontosabb SPCC-hez előbb futtasd az ImageSolver scriptet", "the image has no astrometric solution. For the more accurate SPCC, run the ImageSolver script first" ) };
      return { index: 0, miert: L( "egyik színkalibráció sem futott le, az ok a konzolon olvasható", "none of the color calibrations completed; see the console for the reason" ) };
   }
},
{
   nev: L( "Zöld elszíneződés", "Green cast" ),
   mit: L( "SCNR: visszaveszi a zöld többletet. Kétsávos képnél a kékeszöld OIII-ködöt is kékebbé teszi.", "SCNR: reduces excess green. In dual-band images it also turns teal OIII nebulosity bluer." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.zold.map( ( a, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Teljes", "Full" ),
         leiras: L( "Mérték: %1", "Amount: %1", a.toFixed( 2 ) ),
         run: win => hkSCNR( win, a )
      } ) ) ),
   suggest: ( M, state ) => ( state.dualband || M.green > 0.25 )
      ? { index: 2, miert: state.dualband
          ? L( "kétsávos képnél a csillagok és a háttér így veszti el a zöldes színt. Ha a kékeszöld OIII-ködöt meg akarod tartani, válaszd az enyhét", "in dual-band images this removes the greenish tint from the stars and background. To keep teal OIII nebulosity, choose the mild one" )
          : L( "a kép nagy része zöldes", "much of the image is greenish" ) }
      : ( M.green > 0.05 )
      ? { index: 1, miert: L( "több helyen is van zöld többlet", "there is excess green in several places" ) }
      : { index: 0, miert: L( "nincs számottevő zöld többlet", "there is no significant excess green" ) }
},
{
   nev: L( "Szélek levágása", "Crop edges" ),
   mit: L( "Leveszi az illesztésből és a ditherből maradt hibás széleket.", "Removes the bad edges left by registration and dithering." ),
   variants: () => [ 0, 1, 3, 5 ].map( pc => ( {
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
      return { index: b <= 1 ? 1 : b <= 3 ? 2 : 3, miert: L( "fekete sáv van a kép szélén, körülbelül %1%", "there is a black border, about %1%", b.toFixed( 1 ) ) };
   }
},
{
   nev: L( "Élesítés", "Sharpening" ),
   mit: L( "BlurXTerminator: javítja a csillagokat, és visszahozza a köd részleteit.", "BlurXTerminator: corrects the stars and recovers nebula detail." ),
   crop: true,
   skip: true,
   variants: () => HK.blurx.map( b => ( {
      nev: b.nev,
      leiras: b.correct_only ? L( "Csak a torz csillagokat javítja, a köd marad.", "Only corrects distorted stars and leaves the nebula as it is." )
                             : L( "Csillag: %1, köd: %2", "Stars: %1, nebula: %2", b.stars.toFixed( 2 ), b.nonstellar.toFixed( 2 ) ),
      run: win => hkExecute( hkBlurX( b ), win )
   } ) ),
   suggest: M => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: L( "a kép még zajos, az élesítés a zajból is mintázatot csinálna", "the image is still noisy, and sharpening would turn noise into patterns" ) }
      : { index: 2, miert: L( "ennyi jel elbírja, és ez hozza ki a legtöbb részletet. Ha a szálak vagy a csillagok műviesnek látszanak, válaszd a mérsékeltet", "the signal is good enough for it and it brings out the most detail. If the filaments or stars look artificial, choose the moderate one" ) }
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
   nev: L( "Háttér kiegyenlítése", "Gradient removal" ),
   mit: L( "Kiveszi a fényszennyezés és a Hold okozta átmenetet (GradientCorrection).", "Removes gradients caused by light pollution and the Moon (GradientCorrection)." ),
   ownStretch: true,
   variants: () => [
      { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Nem nyúl a háttérhez.", "Leaves the background as it is." ), run: hkNoop },
      { nev: L( "Csak egyenletes lejtés", "Even slope only" ), leiras: L( "Egyetlen sima átmenetet vesz ki, a halvány ködöt nem követi.", "Removes one smooth slope and does not follow faint nebulosity." ),
        run: win => hkExecute( hkGC( true ), win ) },
      { nev: L( "Teljes", "Full" ), leiras: L( "Foltokat is kiegyenlít, de halvány ködöt is elvihet.", "Also evens out patches, but may remove faint nebulosity." ),
        run: win => hkExecute( hkGC( false ), win ) }
   ],
   suggest: M => {
      let g = hkGradient( M );
      if ( g.amplitude < 1 || g.r2 < 0.35 )
         return { index: 0, miert: L( "nem látszik egyirányú átmenet, az eltérések inkább magából a ködből jönnek", "there is no one-directional gradient; the differences seem to come from the nebula itself" ) };
      return { index: 2, miert: L( "a háttér egyenetlen, és a csillagok már nem zavarják a mérést. Nézd meg, hogy a halvány ködfátyol megmarad-e; ha elhalványul, válaszd az egyenletes lejtést", "the background is uneven, and the stars no longer disturb the measurement. Check that the faint nebulosity survives; if it fades, choose the even slope" ) };
   }
},
{
   nev: L( "Zajszűrés", "Noise reduction" ),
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
         let p = extended ? hkToneParams( M, t ) : hkStretchParams( M, t[0] );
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
      : { index: 2, miert: L( "a halvány ködrészek is jól látszanak. A fényes részeket a következő lépés húzza vissza", "the faint nebulosity shows well too. The next step pulls back the highlights" ) }
},
{
   nev: L( "Fényes részek visszahúzása", "Highlight compression" ),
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
            P.toLightness = true;
            P.preserveHue = true;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: M => ( M.p995 > 0.90 )
      ? { index: 2, miert: L( "a mag majdnem beég. A görbe visszahozza, és nem csinál benne sötét foltot, mint a HDR", "the core is almost burnt out. The curve recovers it without creating dark patches the way HDR does" ) }
      : { index: 3, miert: ( M.p995 > 0.80 ) ? L( "a legfényesebb részek közel vannak a beégéshez", "the brightest parts are close to burning out" ) : L( "részletesebb lesz a köd legfényesebb része, és a kép nem lesz lapos", "the brightest part of the nebula gains detail and the image does not look flat" ) }
},
{
   nev: L( "Porfelhők kiemelése", "Dust and faint detail" ),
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
   suggest: ( M, state ) => state.dualband
      ? { index: 0, miert: L( "kétsávos szűrővel a por alig látszik, itt inkább csak a háttér világosodna", "dust is hardly visible through a dual-band filter; this would mostly brighten the background" ) }
      : { index: 2, miert: L( "szélessávú képnél így látszanak jól a porfelhők. Ha nincs por a képen, vagy zajos a háttér, válaszd a változatlant", "in broadband images this makes the dust clouds show well. If there is no dust in the image or the background is noisy, choose unchanged" ) }
},
{
   nev: L( "Helyi kontraszt", "Local contrast" ),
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
   suggest: () => ( { index: 1, miert: L( "jobban látszanak a szálak, és a kép természetes marad", "the filaments show better and the image stays natural" ) } )
},
{
   nev: L( "Végső kontraszt", "Final contrast" ),
   mit: L( "Finom S-görbe: sötétebb háttér, fényesebb köd.", "Gentle S-curve: darker background, brighter nebula." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      [ [ 0.90, 0.05 ], [ 0.78, 0.10 ] ].map( ( k, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit mélyebb háttér.", "Slightly darker background." ) : L( "Határozottan mélyebb háttér.", "Clearly darker background." ),
         run: ( win, state ) => {
            // A görbe alsó pontja a kép saját háttérszintjéhez igazodik.
            let m = Math.min( 0.35, Math.max( 0.02, hkMeasure( state.win.mainView.image ).med ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ m, m*k[0] ], [ 0.60, 0.60 + k[1] ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: ( M, state ) => state.dust
      ? { index: 0, miert: L( "ez a görbe visszasötétítené az előbb kiemelt porfelhőket", "this curve would darken the dust clouds you have just brought out" ) }
      : ( M.med < 0.07 )
      ? { index: 0, miert: L( "a háttér már most is nagyon sötét", "the background is already very dark" ) }
      : { index: 1, miert: L( "kicsit mélyebb lesz a háttér, és jobban kiemelkedik a köd", "the background gets slightly darker and the nebula stands out more" ) }
},
{
   nev: L( "Telítettség", "Saturation" ),
   mit: L( "CurvesTransformation: élénkebb színek a ködben vagy a galaxisban.", "CurvesTransformation: stronger colors in the nebula or galaxy." ),
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.szin.map( ( y, i ) => ( {
         nev: i == 0 ? L( "Enyhe", "Mild" ) : L( "Erősebb", "Stronger" ),
         leiras: i == 0 ? L( "Kicsit élénkebb színek.", "Slightly stronger colors." ) : L( "Határozottan élénkebb színek.", "Clearly stronger colors." ),
         run: win => {
            let P = new CurvesTransformation;
            P.S = [ [ 0, 0 ], [ 0.50, y ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: () => ( { index: 1, miert: L( "a nyújtás kifakítja a színeket, ez visszahozza őket, és még természetes marad", "the stretch washes out the colors; this brings them back and still looks natural" ) } )
},
{
   nev: L( "Utolsó zajszűrés", "Final noise reduction" ),
   mit: L( "NoiseXTerminator a kész, nyújtott képen.", "NoiseXTerminator on the finished, stretched image." ),
   crop: true,
   variants: () => [ { nev: L( "Változatlan", "Unchanged" ), leiras: L( "Marad a jelenlegi kép.", "Keeps the current image." ), run: hkNoop } ].concat(
      HK.vegsoZaj.map( ( d, i ) => ( {
         nev: [ L( "Enyhe", "Mild" ), L( "Közepes", "Medium" ), L( "Erős", "Strong" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
         leiras: L( "Mérték: %1", "Amount: %1", d.toFixed( 2 ) ),
         run: win => hkNoiseX( win, d )
      } ) ) ),
   suggest: () => ( { index: 2, miert: L( "a világosabb nyújtás után ez simítja ki a háttér szemcséjét. Ha a köd részletei elmosódnak, válaszd az enyhét", "after the brighter stretch this smooths the grain in the background. If nebula detail gets blurred, choose the mild one" ) } )
},
{
   nev: L( "Csillagok visszatétele", "Star recombination" ),
   mit: L( "A csillagok visszakerülnek a ködre.", "Puts the stars back onto the nebula." ),
   needsStars: true,
   variants: () => HK.csillag.map( ( k, i ) => ( {
      nev: [ L( "Halvány", "Faint" ), L( "Visszafogott", "Restrained" ), L( "Közepes", "Medium" ), L( "Teltebb", "Fuller" ) ][i] || L( "Változat %1", "Variant %1", i + 1 ),
      leiras: [ L( "Kevés csillag, a köd uralja a képet.", "Few stars; the nebula dominates." ),
                L( "A ködé a főszerep.", "The nebula takes the lead." ),
                L( "Kiegyensúlyozott.", "Balanced." ),
                L( "Sok és fényes csillag.", "Many bright stars." ) ][i] || "",
      run: ( win, state ) => hkAddStars( win, state, k )
   } ) ),
   suggest: () => ( { index: 1, miert: L( "a csillagok megmaradnak, de nem nyomják el a ködöt. Sűrű csillagmezőnél próbáld a halványat is", "the stars remain but do not overpower the nebula. In dense star fields, try the faint one too" ) } )
}
];

// A csillagkép külön nyújtást kap, és az SCNR kiveszi belőle a zöldes udvart.
function hkAddStars( win, state, k )
{
   let s = hkClone( state.stars, "HK_csillag_nyujtott" );
   try
   {
      hkApplyStretch( s, { c0: [ 0, 0, 0 ], m: hkStarMidtones( state.stretch.m, k ) } );
      hkSCNR( s, 1.00 );
      hkPixelMath( win, "1 - (1 - " + win.mainView.id + ")*(1 - " + s.mainView.id + ")" );
   }
   finally
   {
      hkClose( s );
   }
}

// A csillagok fényessége k-szor kisebb arányban emelkedik, mint a ködé. Így a
// változatok akkor is eltérnek egymástól, ha a köd csak gyenge nyújtást kapott.
function hkStarMidtones( m, k )
{
   let odds = k*m/( 1 - m );
   return Math.min( 0.95, odds/( 1 + odds ) );
}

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

// A színzaj erősebb szűrést kap, mint a fényességzaj.
function hkNoiseX( win, denoise )
{
   hkExecute( hkSet( new NoiseXTerminator, {
      enable_color_separation: true,
      enable_frequency_separation: false,
      denoise: denoise,
      denoise_intensity: denoise,
      denoise_color: Math.min( 1, denoise + 0.15 ),
      iterations: 2
   } ), win );
}

function hkSCNR( win, amount )
{
   let P = new SCNR;
   P.amount = amount;
   if ( SCNR.AverageNeutral !== undefined )
      P.protectionMethod = SCNR.AverageNeutral;
   if ( SCNR.Green !== undefined )
      P.colorToRemove = SCNR.Green;
   P.preserveLightness = true;
   hkExecute( P, win );
}

// Görbe a PixInsight saját adatbázisából, név szerint. Nem talált név: null.
function hkLibraryCurve( fileName, name )
{
   let dir = System.getEnvironmentVariable( "PXI_LIBRARYDIR" );
   if ( !dir || !File.exists( dir + "/" + fileName ) )
      return null;
   for ( let tag of File.readTextFile( dir + "/" + fileName ).matchAll( /<[A-Za-z][^>]*>/g ) )
      if ( tag[0].indexOf( ' name="' + name + '"' ) >= 0 )
      {
         let data = / data="([^"]+)"/.exec( tag[0] );
         if ( data )
            return data[1];
      }
   return null;
}

function hkLogText( data )
{
   if ( data == null )
      return "";
   let usable = t => typeof t == "string" && /f_R\s*:/.test( t );
   let ways = [
      () => String( data ),
      () => {
         let t = "";
         for ( let i = 0; i < data.length; ++i )
            t += String.fromCharCode( typeof data.at == "function" ? data.at( i ) : data[i] );
         return t;
      },
      () => {
         let path = File.systemTempDirectory + "/GuidedOSCProcessing_spcc.log";
         let f = new File;
         f.createForWriting( path );
         f.write( data );
         f.close();
         let t = File.readTextFile( path );
         File.remove( path );
         return t;
      }
   ];
   for ( let w of ways )
      try
      {
         let t = w();
         if ( usable( t ) )
            return t;
      }
      catch ( e )
      {
         // Jöhet a következő módszer.
      }
   return "";
}

// Az SPCC akkor is lefuthat, ha rossz csillagokat párosított össze. Ezt az
// illesztett színfüggvények szórása mutatja: jó párosításnál kicsi, és a
// meredekség pozitív. Kétsávos módban a zöld és a kék csatorna is OIII, ezért ott
// a B/G illesztés mindig vízszintes; csak az R/G számít.
// Eredmény: { bad, sigma }; a sigma null, ha a napló nem olvasható.
function hkReadSPCC( log, snr, dualband )
{
   let fit = {};
   for ( let m of log.matchAll( /f_([RB])\s*:\s*[RB]\/G\s*=\s*([-+][\d.eE+-]+)\*[^,\n]*,\s*sigma\s*=\s*([\d.eE+-]+)/g ) )
      fit[m[1]] = { slope: parseFloat( m[2] ), sigma: parseFloat( m[3] ) };
   if ( !fit.R || !fit.B )   // csak a szokásos küszöb eredményét fogadjuk el
      return { bad: snr < 40, sigma: null };
   let good = f => f.slope > 0.01 && f.sigma < HK.spccSzoras;
   return { bad: !( good( fit.R ) && ( dualband || good( fit.B ) ) ), sigma: fit.R.sigma };
}

function hkSPCC( win, dualband )
{
   let P = new SpectrophotometricColorCalibration;
   P.applyCalibration = true;
   P.narrowbandMode = dualband;
   P.narrowbandOptimizeStars = false;
   if ( dualband )
   {
      P.redFilterWavelength = 656.3;    // H-alfa
      P.greenFilterWavelength = 500.7;  // OIII
      P.blueFilterWavelength = 500.7;   // OIII
      P.redFilterBandwidth = P.greenFilterBandwidth = P.blueFilterBandwidth = HK.dualband;
   }
   else
   {
      let c = HK.spccSzurok.map( n => hkLibraryCurve( "filters.xspd", n ) );
      let qe = hkLibraryCurve( "filters.xspd", "Ideal QE curve" );
      if ( c.indexOf( null ) >= 0 || qe == null )
         throw new Error( L( "Az SPCC szűrőgörbéit nem találom a PixInsight adatbázisában.", "Cannot find the SPCC filter curves in the PixInsight database." ) );
      P.redFilterTrCurve = c[0];
      P.redFilterName = HK.spccSzurok[0];
      P.greenFilterTrCurve = c[1];
      P.greenFilterName = HK.spccSzurok[1];
      P.blueFilterTrCurve = c[2];
      P.blueFilterName = HK.spccSzurok[2];
      P.deviceQECurve = qe;             // a színes szenzor görbéi már tartalmazzák a QE-t
      P.deviceQECurveName = "Ideal QE curve";
   }
   // Fehér: átlagos spirálgalaxis, ha a görbéje elérhető; különben egyenletes fotonfluxus.
   let white = hkLibraryCurve( "white-references.xspd", "Average Spiral Galaxy" );
   P.whiteReferenceSpectrum = white || "1,1.0,500,1.0,1000,1.0,1500,1.0,2000,1.0,2500,1.0";
   P.whiteReferenceName = white ? "Average Spiral Galaxy" : "Photon Flux";
   console.writeln( "  SPCC: " + ( dualband ? "H-alpha 656.3 / OIII 500.7" : HK.spccSzurok[0] ) + ", " + P.whiteReferenceName );
   P.autoLimitMagnitude = true;
   P.neutralizeBackground = true;
   P.backgroundUseROI = false;
   P.backgroundLow = -2.80;
   P.backgroundHigh = 2.00;
   P.generateGraphs = false;
   P.generateStarMaps = false;
   P.generateTextFiles = false;
   let done = false, reason = "", sigma = null;
   for ( let snr of HK.spccSNR )
   {
      P.psfMinSNR = snr;
      console.writeln( "  " + L( "SPCC, legkisebb csillag jel-zaj arány: %1", "SPCC, minimum star signal-to-noise ratio: %1", snr ) );
      let before = hkClone( win, "HK_spcc_elott" ), log = "";
      try
      {
         let logging = typeof console.beginLog == "function" && typeof console.endLog == "function";
         if ( logging )
            console.beginLog();
         let ok = false;
         try
         {
            ok = P.executeOn( win.mainView ) !== false;
         }
         catch ( e )
         {
            console.warningln( "** " + e );
         }
         finally
         {
            if ( logging )
               log = hkLogText( console.endLog() );
         }
         if ( !ok )
            continue;
         let fit = hkReadSPCC( log, snr, dualband );
         if ( !fit.bad )
         {
            done = true;
            sigma = fit.sigma;
            break;
         }
         reason = L( "Az SPCC eredménye nem megbízható: a katalógus csillagai nem illeszkednek a képre.", "The SPCC result is not reliable: the catalog stars do not match the image." );
         // Az illesztés hibás: az SPCC előtti kép kerül vissza.
         console.warningln( "** " + reason );
         win.mainView.beginProcess( UndoFlag.NoSwapFile );
         win.mainView.image.assign( before.mainView.image );
         win.mainView.endProcess();
      }
      finally
      {
         hkClose( before );
      }
   }
   if ( !done )
      throw new Error( reason || L( "Az SPCC nem futott le. Az ok a konzolon olvasható.", "SPCC did not complete. See the console for the reason." ) );
   hkCheckColor( win );
   return sigma;
}

function hkSimpleColor( win )
{
   let P = new ColorCalibration;
   P.structureDetection = true;
   hkExecute( P, win );
   hkCheckColor( win );
}

function hkCheckColor( win )
{
   for ( let c of hkMeasure( win.mainView.image ).channels )
      if ( !( c > 0 && c < 0.95 ) )
         throw new Error( L( "A színkalibráció egy csatornát elrontott.", "The color calibration ruined one of the channels." ) );
}

// Kétsávos szűrőre utaló név a fejlécben.
function hkIsDualband( win )
{
   return win.keywords.some( k => String( k.name ).trim().toUpperCase() == "FILTER" &&
                                  /extreme|enhance|ultimate|dual|duo|nbz|alp-?t|tri-?band|quad|ha.*o3|ha.*oiii/i.test( String( k.value ) ) );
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
      this.setScaledMinSize( 230, 300 );   // öt változat is kiférjen egymás mellé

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
         info.step.mit + "</p><p><b>" +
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
         ( info.step.crop ? L( "Ez egy kivágat a kép fényes részéről; a kiválasztott változat a teljes képen fut le. ",
                               "This is a crop of a bright part of the image; the variant you choose is applied to the full image. " ) : "" ) +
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
      buttons.addStretch();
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
      if ( HKDialog.lastSize )
         this.resize( HKDialog.lastSize[0], HKDialog.lastSize[1] );
      else
      {
         let k = this.displayPixelRatio || 1;
         this.resize( Math.round( 1280*k ), Math.round( 760*k ) );
      }
   }

   finish( choice )
   {
      this.choice = choice;
      HKDialog.lastSize = [ this.width, this.height ];
      this.ok();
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
   let result = { win: hkClone( source, "HK_munka" ), stars: state.stars, stretch: state.stretch, dualband: state.dualband, dust: state.dust };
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

function hkPreviewSource( state, M )
{
   let img = state.win.mainView.image;
   let w = Math.min( HK.probaSzelesseg, img.width ), h = Math.min( HK.probaMagassag, img.height );
   let c = hkBrightestCell( M );
   let x = Math.round( Math.min( img.width - w,  Math.max( 0, c.x*img.width - w/2 ) ) );
   let y = Math.round( Math.min( img.height - h, Math.max( 0, c.y*img.height - h/2 ) ) );
   let win = hkClone( state.win, "HK_kivagat" );
   hkCrop( win, x, y, img.width - w - x, img.height - h - y );
   return win;
}

function hkApplicable( step, state )
{
   return !step.needsStars || state.stars != null;
}

function hkRunStep( i, state, canBack )
{
   let step = hkSteps[i];
   console.show();
   console.noteln( "<end><cbr><br>* " + L( "%1/%2. lépés: %3 - változatok számolása...", "Step %1 of %2: %3 - computing variants...", i + 1, hkSteps.length, step.nev ) );
   console.flush();
   CoreApplication.processEvents();

   let M = hkMeasure( state.win.mainView.image );
   let variants = step.variants( state );
   let suggestion = null, usable = [];

   let source = state.win, results = [], bitmaps = [], choice, picked = null;
   try
   {
      if ( step.crop )
         source = hkPreviewSource( state, M );
      // Közös megjelenítési nyújtás, hogy a változatok összehasonlíthatók legyenek.
      let shared = ( state.linear && !step.ownStretch ) ? hkStretchParams( M, 0.20 ) : null;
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
      suggestion = step.suggest( M, state, variants );
      suggestion.index = Math.min( suggestion.index, variants.length - 1 );

      let next = null;
      for ( let j = i + 1; j < hkSteps.length && next == null; ++j )
         if ( !hkSteps[j].needsStars || results[suggestion.index].stars != null )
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

   return { action: "next", state: {
      win: picked.win,
      stars: picked.stars,
      stretch: picked.stretch,
      dualband: picked.dualband,
      dust: picked.dust,
      linear: state.linear && !step.stretches,
      starless: step.needsStars ? state.win : null,
      starsBack: !!step.needsStars,
      log: state.log.concat( [ choice.index == suggestion.index
                               ? L( "%1: %2 (javasolt)", "%1: %2 (recommended)", step.nev, variants[choice.index].nev )
                               : L( "%1: %2", "%1: %2", step.nev, variants[choice.index].nev ) ] )
   } };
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

function hkFinish( state, baseId )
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

function hkConfirmQuit()
{
   return hkAsk( L( "Biztosan kilépsz? Az eddigi választásaid elvesznek, az eredeti kép változatlan marad.", "Do you really want to quit? Your choices so far will be lost; the original image stays unchanged." ) );
}

function hkMain()
{
   CoreApplication.ensureMinimumVersion( 1, 9, 4 );
   hkLoadLanguage();

   let src = ImageWindow.activeWindow;
   if ( !src || src.isNull )
      return hkError( L( "Nincs megnyitott kép. Nyisd meg a színes mastert, és indítsd újra a scriptet.", "No image is open. Open the color master and start the script again." ) );
   if ( src.mainView.image.numberOfChannels < 3 )
      return hkError( L( "Ez mono kép. A script összeállított, színes (RGB) képpel dolgozik. Ha OSC kamerával készült, előbb debayerezd; mono szűrős képhez a Guided Mono Processing való.", "This is a mono image. The script works with a stacked color (RGB) image. If it comes from an OSC camera, debayer it first; for mono filter data use Guided Mono Processing." ) );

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

   if ( hkMeasure( src.mainView.image ).med > 0.10 &&
        !hkAsk( L( "Ez a kép már nyújtottnak látszik, a script viszont lineáris képre készült. Folytassam így is?", "This image already looks stretched, but the script is made for linear images. Continue anyway?" ) ) )
      return;

   let baseId = src.mainView.id;
   let history = [];   // { i, state } - ide lehet visszalépni
   try
   {
      let state = { win: hkClone( src, "HK_munka" ), stars: null, stretch: null, dualband: hkIsDualband( src ), dust: false,
                    linear: true, log: [], starless: null, starsBack: false };
      let i = 0;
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
            r = hkRunStep( i, state, history.length > 0 );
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

         if ( r.action == "next" )
         {
            history.push( { i: i, state: state } );
            state = r.state;
            ++i;
         }
         else if ( r.action == "skip" )
         {
            history.push( { i: i, state: state } );
            state = Object.assign( {}, state, { log: state.log.concat( [ L( "%1: kihagyva", "%1: skipped", hkSteps[i].nev ) ] ) } );
            ++i;
         }
         else if ( r.action == "back" )
         {
            let h = history.pop();
            hkDiscard( state, h.state );
            state = h.state;
            i = h.i;
         }
         else if ( r.action == "stop" )
            break;
         else   // Mégsem, vagy bezárt ablak; a kérdésre már igennel felelt
            return;
      }
      hkFinish( state, baseId );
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
