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
// ============================================================================

#engine v8

#feature-id    GuidedMonoProcessing : Utilities > GuidedMonoProcessing
#feature-info  Guided step-by-step processing of a linear mono image with side-by-side variants (Hungarian user interface).

var HK_TITLE   = "Guided Mono Processing";
var HK_VERSION = "1.10";

// ---------------------------------------------------------------------------
// BEÁLLÍTÁSOK - ezeket nyugodtan átírhatod
// ---------------------------------------------------------------------------

var HK = {
   // A lassú lépések (BlurX, NoiseX) változatai ekkora kivágaton készülnek,
   // utána csak a kiválasztott fut le a teljes képen.
   probaSzelesseg: 1200,
   probaMagassag:  900,

   blurx: [
      { nev: "Csak csillagjavítás", correct_only: true,  stars: 0.00, nonstellar: 0.00 },
      { nev: "Mérsékelt élesítés",  correct_only: false, stars: 0.45, nonstellar: 0.60 },
      { nev: "Erős élesítés",       correct_only: false, stars: 0.60, nonstellar: 0.90 }
   ],
   noisex:   [ 0.50, 0.70, 0.85 ],   // zajszűrés a lineáris, csillagtalan képen
   // Nyújtás: [ a háttér (medián) célszintje, a legfényesebb 1% határának célszintje ]
   nyujtas:  [ [ 0.14, 0.46 ], [ 0.17, 0.55 ], [ 0.21, 0.63 ] ],
   hdr:      [ 8, 6 ],               // HDRMultiscaleTransform rétegszám
   lhe:      [ 0.25, 0.50 ],         // LocalHistogramEqualization mértéke
   vegsoZaj: [ 0.10, 0.35, 0.70 ],   // zajszűrés a nyújtott képen
   csillag:  [ 10, 5, 2.5 ]          // nagyobb szám = visszafogottabb csillagok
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
      throw new Error( "Egy PixInsight-folyamat nem futott le. A részletek a konzolon olvashatók." );
}

function hkSet( P, values )
{
   // Csak azt állítja be, amit a telepített verzió ismer.
   for ( let key in values )
      if ( P[key] !== undefined )
         P[key] = values[key];
      else
         console.warningln( "** Ismeretlen paraméter, kihagyva: " + key );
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
         throw new Error( "A BlurXTerminator Hold/bolygó módját nem sikerült kikapcsolni." );
   if ( P.auto_nonstellar_psf === false )
      throw new Error( "A BlurXTerminator automatikus PSF beállítását nem sikerült bekapcsolni." );
   console.writeln( "  Hold/bolygó mód: " + ( keys.length ? "kikapcsolva (" + keys.join( ", " ) + ")"
                                                          : "nem találtam ilyen paramétert" ) );
   if ( keys.length == 0 && P.ml_version !== undefined )
   {
      // Az új RC Astro csomagban van ilyen mód: inkább álljunk meg, mint hogy
      // észrevétlenül Hold-beállítással fusson.
      console.warningln( "** A BlurXTerminator paraméterei:" );
      console.writeln( hkSource( P ) );
      throw new Error( "Nem találom a BlurXTerminator Hold/bolygó módjának kapcsolóját. A paraméterlista a konzolon van, azt küldd el." );
   }
   return P;
}

function hkClone( src, id )
{
   let img = src.mainView.image;
   let win = new ImageWindow( img.width, img.height, 1, 32, true, false, id );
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
      console.warningln( "** Az asztrometriai megoldást nem sikerült átvinni: " + e );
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

function hkMeasure( image )
{
   let W = image.width, H = image.height;
   let step = Math.max( 1, Math.floor( Math.sqrt( W*H/60000 ) ) );
   let N = 8;   // 8x8 mezős rács
   let cells = [];
   for ( let i = 0; i < N*N; ++i )
      cells.push( [] );
   let all = [], pairs = [];
   for ( let y = Math.floor( step/2 ); y < H; y += step )
      for ( let x = Math.floor( step/2 ); x < W - 4; x += step )
      {
         let v = image.sample( x, y, 0 );
         let d = Math.abs( v - image.sample( x + 4, y, 0 ) );
         all.push( v );
         pairs.push( [ v, d ] );
         cells[ Math.floor( y*N/H )*N + Math.floor( x*N/W ) ].push( v );
      }
   hkSort( all );
   let med = hkQuantile( all, 0.5 );
   // Zaj: szomszédos pixelek eltérése a kép sötétebbik felében.
   let dark = hkSort( pairs.filter( p => p[0] <= med ).map( p => p[1] ) );
   let noise = Math.max( 1.0e-9, 1.4826*hkQuantile( dark, 0.5 )/Math.SQRT2 );
   return {
      med: med,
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
   test( ( t, d ) => image.sample( d, t, 0 ),         H, W );
   test( ( t, d ) => image.sample( W - 1 - d, t, 0 ), H, W );
   test( ( t, d ) => image.sample( t, d, 0 ),         W, H );
   test( ( t, d ) => image.sample( t, H - 1 - d, 0 ), W, H );
   return worst;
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
// LÉPÉSEK
//
// variants( state ) -> [ { nev, leiras, run( win, state ) } ]
// suggest( M, state ) -> { index, miert }
// ---------------------------------------------------------------------------

function hkNoop() {}

var hkSteps = [
{
   nev: "Szélek levágása",
   mit: "Leveszi az illesztésből és a ditherből maradt hibás széleket.",
   variants: () => [ 0, 1, 3 ].map( pc => ( {
      nev: pc == 0 ? "Nincs vágás" : "Vágás: " + pc + "%",
      leiras: pc == 0 ? "A teljes képmező megmarad." : "Minden oldalról " + pc + "% lekerül.",
      run: pc == 0 ? hkNoop : win => {
         let w = Math.round( win.mainView.image.width*pc/100 );
         let h = Math.round( win.mainView.image.height*pc/100 );
         hkCrop( win, w, h, w, h );
      }
   } ) ),
   suggest: ( M, state ) => {
      let b = hkBlackBorder( state.win.mainView.image );
      if ( b == 0 )
         return { index: 0, miert: "nem találtam fekete sávot a széleken. Ha halvány csíkot látsz, válaszd az 1%-ot" };
      return { index: b <= 1 ? 1 : 2, miert: "fekete sáv van a kép szélén, körülbelül " + b.toFixed( 1 ) + "%" };
   }
},
{
   nev: "Élesítés",
   mit: "BlurXTerminator: javítja a csillagokat, és visszahozza a köd részleteit.",
   crop: true,
   skip: true,
   variants: () => HK.blurx.map( b => ( {
      nev: b.nev,
      leiras: b.correct_only ? "Csak a torz csillagokat javítja, a köd marad."
                             : "Csillag: " + b.stars.toFixed( 2 ) + ", köd: " + b.nonstellar.toFixed( 2 ),
      run: win => hkExecute( hkBlurX( b ), win )
   } ) ),
   suggest: M => ( hkSNR( M ) < 6 )
      ? { index: 0, miert: "a kép még zajos, az élesítés a zajból is mintázatot csinálna" }
      : { index: 1, miert: "ennyi jel elbírja, és nem lesz műviesen éles. Az erőset akkor válaszd, ha a szálak ott is természetesek" }
},
{
   nev: "Csillagok leválasztása",
   mit: "StarXTerminator közvetlenül az élesítés után, még a lineáris képen. Innentől minden lépés csak a ködöt éri.",
   variants: () => [
      { nev: "Csillagok nélkül", leiras: "A csillagok külön képre kerülnek.",
        run: ( win, state, result ) => {
           hkExecute( hkSet( new StarXTerminator, { unscreen: false } ), win );
           let stars = hkClone( state.win, "HK_csillagok" );
           result.stars = stars;
           hkPixelMath( stars, stars.mainView.id + " - " + win.mainView.id );
        } },
      { nev: "Csillagokkal együtt", leiras: "Nem választja szét a képet.", run: hkNoop }
   ],
   suggest: () => ( { index: 0, miert: "így sem a háttér kiegyenlítését, sem a nyújtást nem zavarják a csillagok" } )
},
{
   nev: "Háttér kiegyenlítése",
   mit: "Kiveszi a fényszennyezés és a Hold okozta átmenetet (GradientCorrection).",
   ownStretch: true,
   variants: () => [
      { nev: "Változatlan", leiras: "Nem nyúl a háttérhez.", run: hkNoop },
      { nev: "Csak egyenletes lejtés", leiras: "Egyetlen sima átmenetet vesz ki, a halvány ködöt nem követi.",
        run: win => hkExecute( hkGC( true ), win ) },
      { nev: "Teljes", leiras: "Foltokat is kiegyenlít, de halvány ködöt is elvihet.",
        run: win => hkExecute( hkGC( false ), win ) }
   ],
   suggest: M => {
      let g = hkGradient( M );
      if ( g.amplitude < 1 || g.r2 < 0.35 )
         return { index: 0, miert: "nem látszik egyirányú átmenet, az eltérések inkább magából a ködből jönnek" };
      return { index: 1, miert: "a háttér egy irányban lejt. Nézd meg, hogy a halvány ködfátyol megmarad-e, mert ez a lépés könnyen elviszi" };
   }
},
{
   nev: "Zajszűrés",
   mit: "NoiseXTerminator a még lineáris képen.",
   crop: true,
   skip: true,
   variants: () => [ { nev: "Változatlan", leiras: "Nincs zajszűrés.", run: hkNoop } ].concat( HK.noisex.map( ( d, i ) => ( {
      nev: [ "Enyhe", "Közepes", "Erős" ][i] || "Változat " + ( i + 1 ),
      leiras: "Mérték: " + d.toFixed( 2 ),
      run: win => hkNoiseX( win, d )
   } ) ) ),
   suggest: M => {
      let s = hkSNR( M );
      if ( s < 6 )
         return { index: 3, miert: "a jel gyenge a zajhoz képest" };
      if ( s < 80 )
         return { index: 2, miert: "itt, a lineáris képen érdemes rendesen szűrni, hogy a nyújtás után már ne kelljen" };
      return { index: 1, miert: "nagyon jó a jel-zaj arány, elég egy kevés" };
   }
},
{
   nev: "Nyújtás",
   mit: "Innentől látható, nem lineáris a kép.",
   stretches: true,
   variants: state => HK.nyujtas.map( ( t, i ) => ( {
      nev: [ "Sötétebb", "Közepes", "Világosabb" ][i] || "Változat " + ( i + 1 ),
      leiras: "Háttér: " + t[0].toFixed( 2 ) + ", fényes részek: legfeljebb " + t[1].toFixed( 2 ),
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
      ? { index: 0, miert: "halvány a jel, a világosabb nyújtás a zajt is felhozná" }
      : { index: 1, miert: "a halvány részek is látszanak, és marad mozgástér a kontrasztnak" }
},
{
   nev: "Fényes részek visszahúzása",
   mit: "HDRMultiscaleTransform: részletet hoz vissza a köd legfényesebb részén.",
   variants: () => [ { nev: "Változatlan", leiras: "Marad a jelenlegi kép.", run: hkNoop } ].concat(
      HK.hdr.map( ( n, i ) => ( {
         nev: i == 0 ? "Enyhe" : "Erősebb",
         leiras: n + " réteg",
         run: win => {
            let P = new HDRMultiscaleTransform;
            P.numberOfLayers = n;
            P.numberOfIterations = 1;
            P.medianTransform = true;
            P.luminanceMask = true;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: M => ( {
      index: 1,
      miert: ( M.p995 > 0.80 ) ? "a legfényesebb részek közel vannak a beégéshez" : "részletesebb lesz a köd legfényesebb része, és a kép nem lesz lapos"
   } )
},
{
   nev: "Helyi kontraszt",
   mit: "LocalHistogramEqualization: kiemeli a szálakat és a sötét porsávokat.",
   variants: () => [ { nev: "Változatlan", leiras: "Marad a jelenlegi kép.", run: hkNoop } ].concat(
      HK.lhe.map( ( a, i ) => ( {
         nev: i == 0 ? "Enyhe" : "Erősebb",
         leiras: "Mérték: " + a.toFixed( 2 ),
         run: win => {
            let P = new LocalHistogramEqualization;
            P.radius = 110;
            P.slopeLimit = 1.5;
            P.amount = a;
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: () => ( { index: 1, miert: "jobban látszanak a szálak, és a kép természetes marad" } )
},
{
   nev: "Végső kontraszt",
   mit: "Finom S-görbe: sötétebb háttér, fényesebb köd.",
   variants: () => [ { nev: "Változatlan", leiras: "Marad a jelenlegi kép.", run: hkNoop } ].concat(
      [ [ 0.90, 0.05 ], [ 0.78, 0.10 ] ].map( ( k, i ) => ( {
         nev: i == 0 ? "Enyhe" : "Erősebb",
         leiras: i == 0 ? "Kicsit mélyebb háttér." : "Határozottan mélyebb háttér.",
         run: ( win, state ) => {
            // A görbe alsó pontja a kép saját háttérszintjéhez igazodik.
            let m = Math.min( 0.35, Math.max( 0.02, state.win.mainView.image.median() ) );
            let P = new CurvesTransformation;
            P.K = [ [ 0, 0 ], [ m, m*k[0] ], [ 0.60, 0.60 + k[1] ], [ 1, 1 ] ];
            hkExecute( P, win );
         }
      } ) ) ),
   suggest: M => ( M.med < 0.07 )
      ? { index: 0, miert: "a háttér már most is nagyon sötét" }
      : { index: 1, miert: "kicsit mélyebb lesz a háttér, és jobban kiemelkedik a köd" }
},
{
   nev: "Utolsó zajszűrés",
   mit: "NoiseXTerminator a kész, nyújtott képen.",
   crop: true,
   variants: () => [ { nev: "Változatlan", leiras: "Marad a jelenlegi kép.", run: hkNoop } ].concat(
      HK.vegsoZaj.map( ( d, i ) => ( {
         nev: [ "Enyhe", "Közepes", "Erős" ][i] || "Változat " + ( i + 1 ),
         leiras: "Mérték: " + d.toFixed( 2 ),
         run: win => hkNoiseX( win, d )
      } ) ) ),
   suggest: () => ( { index: 1, miert: "a kontrasztlépések után maradt szemcsét csökkenti, és a részletek megmaradnak. Ha a háttér még szemcsés, próbáld az erősebbeket" } )
},
{
   nev: "Csillagok visszatétele",
   mit: "A csillagok visszakerülnek a ködre.",
   needsStars: true,
   variants: () => HK.csillag.map( ( k, i ) => ( {
      nev: [ "Visszafogott", "Közepes", "Teltebb" ][i] || "Változat " + ( i + 1 ),
      leiras: [ "A ködé a főszerep.", "Kiegyensúlyozott.", "Sok és fényes csillag." ][i] || "",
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
   suggest: () => ( { index: 1, miert: "természetes marad, és a csillagok nem nyomják el a ködöt" } )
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
      this.setScaledMinSize( 300, 300 );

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

class HKDialog extends Dialog
{
   // info: { szam, osszes, step, bitmaps, variants, suggestion, next, canBack }
   constructor( info )
   {
      super();
      this.choice = { action: "cancel" };
      this.windowTitle = HK_TITLE + " " + HK_VERSION + " - " + info.szam + "/" + info.osszes + ". " + info.step.nev;
      this.userResizable = true;

      this.head = new Label( this );
      this.head.useRichText = true;
      this.head.wordWrapping = true;
      this.head.text = "<p><b>" + info.szam + "/" + info.osszes + ". lépés: " + info.step.nev + "</b><br/>" +
                       info.step.mit + "</p><p><b>Javaslatom: " + info.variants[info.suggestion.index].nev +
                       "</b>, mert " + info.suggestion.miert + ".</p>";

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
         label.text = "<b>" + ( i + 1 ) + ". " + v.nev + ( best ? " - ezt javaslom" : "" ) + "</b><br/>" + v.leiras;

         let button = new PushButton( this );
         button.text = best ? "Ezt választom (javasolt)" : "Ezt választom";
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
      this.foot.text = ( info.step.crop ? "Ez egy kivágat a kép fényes részéről; a kiválasztott változat a teljes képen fut le. " : "" ) +
                       "Görgővel nagyíthatsz, húzással mozgathatod a képet, mindegyik együtt mozog. " +
                       ( info.next ? "Utána ezt javaslom: " + info.next + "." : "Ez az utolsó lépés." );

      let buttons = new HorizontalSizer;
      buttons.spacing = 8;
      let add = ( text, action, enabled ) => {
         let b = new PushButton( this );
         b.text = text;
         b.enabled = enabled;
         b.onClick = () => this.finish( { action: action } );
         buttons.add( b );
      };
      add( "Vissza az előző lépéshez", "back", info.canBack );
      add( "Lépés kihagyása", "skip", !info.step.stretches );
      buttons.addStretch();
      add( "Befejezés itt", "stop", true );
      add( "Mégsem", "cancel", true );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 8;
      this.sizer.add( this.head );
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
   let result = { win: hkClone( source, "HK_munka" ), stars: state.stars, stretch: state.stretch };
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
   console.noteln( "<end><cbr><br>* " + ( i + 1 ) + "/" + hkSteps.length + ". lépés: " + step.nev + " - változatok számolása..." );
   console.flush();
   CoreApplication.processEvents();

   let M = hkMeasure( state.win.mainView.image );
   let variants = step.variants( state );
   let suggestion = step.suggest( M, state );
   suggestion.index = Math.min( suggestion.index, variants.length - 1 );

   let source = state.win, results = [], bitmaps = [], choice, picked = null;
   try
   {
      if ( step.crop )
         source = hkPreviewSource( state, M );
      // Közös megjelenítési nyújtás, hogy a változatok összehasonlíthatók legyenek.
      let shared = ( state.linear && !step.ownStretch ) ? hkStretchParams( state.win.mainView.image, 0.20 ) : null;
      for ( let v of variants )
      {
         console.writeln( "<end><cbr>  " + v.nev );
         console.flush();
         CoreApplication.processEvents();
         let r = hkCompute( step, v, state, source );
         results.push( r );
         bitmaps.push( hkRender( r.win, state.linear && !step.stretches, shared ) );
      }

      let next = null;
      for ( let j = i + 1; j < hkSteps.length && next == null; ++j )
         if ( !hkSteps[j].needsStars || results[suggestion.index].stars != null )
            next = hkSteps[j].nev;

      let dialog = new HKDialog( { szam: i + 1, osszes: hkSteps.length, step: step, bitmaps: bitmaps,
                                   variants: variants, suggestion: suggestion, next: next, canBack: canBack } );
      dialog.execute();
      choice = dialog.choice;
      for ( let p of dialog.panels )
         p.dropCache();

      if ( choice.action == "pick" )
      {
         if ( step.crop )
         {
            console.writeln( "<end><cbr>  A kiválasztott változat a teljes képen: " + variants[choice.index].nev );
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
      linear: state.linear && !step.stretches,
      starless: step.needsStars ? state.win : null,
      starsBack: !!step.needsStars,
      log: state.log.concat( [ step.nev + ": " + variants[choice.index].nev +
                               ( choice.index == suggestion.index ? " (javasolt)" : "" ) ] )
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
   console.noteln( "<end><cbr><br>* Kész. A választásaid:" );
   for ( let line of state.log )
      console.writeln( "  - " + line );

   let extra = "";
   if ( state.linear )
      extra += "<p>A kép még lineáris, ezért sötétnek látszik. Megnézéséhez használd az STF automatikus nyújtását.</p>";
   if ( state.stars && !state.starsBack )
      extra += "<p>A csillagokat még nem tettük vissza, ezek külön képen vannak.</p>";
   if ( state.starless )
      hkShow( state.starless, baseId + "_csillagtalan" );
   if ( state.stars )
      hkShow( state.stars, baseId + "_csillagok" );
   hkShow( state.win, baseId + "_kidolgozott" );
   state.win.bringToFront();
   ( new MessageBox( "<p>Elkészült: <b>" + state.win.mainView.id + "</b></p>" + extra +
                     "<p>Még nincs elmentve; a File menüben mentheted. Az eredeti kép változatlan.</p>",
                     HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
}

function hkError( text )
{
   ( new MessageBox( text, HK_TITLE, StdIcon.Error, StdButton.Ok ) ).execute();
}

function hkAsk( text )
{
   return ( new MessageBox( text, HK_TITLE, StdIcon.Question, StdButton.Yes, StdButton.No ) ).execute() == StdButton.Yes;
}

function hkMain()
{
   CoreApplication.ensureMinimumVersion( 1, 9, 4 );

   let src = ImageWindow.activeWindow;
   if ( !src || src.isNull )
      return hkError( "Nincs megnyitott kép. Nyisd meg a mono mastert, és indítsd újra a scriptet." );
   if ( src.mainView.image.numberOfChannels != 1 )
      return hkError( "Ez színes kép. A script egyetlen mono képpel dolgozik, például H-alfa, OIII, SII vagy luminancia." );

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
      return hkError( "Nem találom ezt a kiegészítőt: " + missing.join( ", " ) );

   if ( src.mainView.image.median() > 0.10 &&
        !hkAsk( "Ez a kép már nyújtottnak látszik, a script viszont lineáris képre készült. Folytassam így is?" ) )
      return;

   let baseId = src.mainView.id;
   let history = [];   // { i, state } - ide lehet visszalépni
   try
   {
      let state = { win: hkClone( src, "HK_munka" ), stars: null, stretch: null,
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
                 !hkAsk( "<p>Hiba ennél a lépésnél: " + hkSteps[i].nev + "</p><p>" + e +
                         "</p><p>Kihagyjam, és menjek tovább?</p>" ) )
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
            state = Object.assign( {}, state, { log: state.log.concat( [ hkSteps[i].nev + ": kihagyva" ] ) } );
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
         else   // Mégsem, vagy bezárt ablak
         {
            if ( hkAsk( "Biztosan kilépsz? Az eddigi választásaid elvesznek, az eredeti kép változatlan marad." ) )
               return;
         }
      }
      hkFinish( state, baseId );
   }
   catch ( e )
   {
      console.criticalln( "<end><cbr>*** " + e );
      hkError( "<p>A script leállt:</p><p>" + e + "</p><p>Az eredeti kép változatlan.</p>" );
   }
   finally
   {
      for ( let w of hkWindows.slice() )
         hkClose( w );
   }
}

hkMain();
