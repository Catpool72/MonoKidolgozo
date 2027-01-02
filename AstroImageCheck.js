// ============================================================================
// AstroImageCheck.js - nyers és kész asztrofotók kiértékelése
//
// Megméri a képet, és pontonként megmondja, mi van rendben, mire kell figyelni, és mit lehet tenni:
// gradiens, foltok, színek, zaj, csíkozás, szélek, beégés, csillagok mérete és alakja, sarkok.
// A képet csak olvassa, nem módosítja.
//
// Kell hozzá: PixInsight 1.9.4 vagy újabb.
// ============================================================================

#engine v8

#feature-id    AstroImageCheck : Utilities > Astro Image Check
#feature-info  Measures an unprocessed master or a finished astrophoto and explains what is good, what needs attention and what to do (user interface in Hungarian and English).

var HK_TITLE   = "Astro Image Check";
var HK_VERSION = "1.0";

// Közös a Guided scriptekkel, így a nyelvet csak egyszer kell kiválasztani.
var HK_LANG_KEY = "GuidedMonoProcessing/language";
var hkLang = "hu";

function L( hu, en, ...args )
{
   return ( hkLang == "en" ? en : hu ).replace( /%(\d)/g, ( m, n ) => String( args[n - 1] ) );
}

function hkLoadLanguage()
{
   try
   {
      let v = String( Settings.read( HK_LANG_KEY, DataType.String ) );
      if ( v == "hu" || v == "en" )
         hkLang = v;
   }
   catch ( e )
   {
      // Nincs mentett beállítás: marad a magyar.
   }
}

function hkSetLanguage( lang )
{
   hkLang = lang;
   try
   {
      Settings.write( HK_LANG_KEY, DataType.String, lang );
   }
   catch ( e )
   {
      console.warningln( "** " + L( "A nyelvet nem sikerült megjegyezni: %1", "Could not save the language setting: %1", e ) );
   }
}

// ---------------------------------------------------------------------------
// FÁJLOK
// ---------------------------------------------------------------------------

function hkFolder( path )
{
   return path.replace( /[\/\\][^\/\\]*$/, "" );
}

function hkName( path )
{
   return path.replace( /^.*[\/\\]/, "" );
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

// Szabad fájlnév: meglévő fájlt nem ír felül.
function hkFreePath( base )
{
   let path = base + ".txt";
   for ( let i = 2; File.exists( path ); ++i )
      path = base + "_" + i + ".txt";
   return path;
}

// ---------------------------------------------------------------------------
// SZÁMOLÁS
// ---------------------------------------------------------------------------

function hkSorted( a )
{
   return Float64Array.from( a ).sort();
}

function hkQuantile( sorted, q )
{
   return sorted.length ? sorted[Math.min( sorted.length - 1, Math.max( 0, Math.round( q*( sorted.length - 1 ) ) ) )] : 0;
}

function hkMedian( a )
{
   return hkQuantile( hkSorted( a ), 0.5 );
}

// A szórás becslése a mediántól való eltérésekből: a kiugró értékek nem rontják el.
function hkMad( a, m )
{
   if ( m === undefined )
      m = hkMedian( a );
   return 1.4826*hkMedian( Array.from( a, v => Math.abs( v - m ) ) );
}

function hkRange( a, low, high )
{
   let s = hkSorted( a );
   return hkQuantile( s, high ) - hkQuantile( s, low );
}

function hkMtf( m, x )
{
   return x <= 0 ? 0 : x >= 1 ? 1 : ( m - 1 )*x/( ( 2*m - 1 )*x - m );
}

// Súlyozott legkisebb négyzetes illesztés.
function hkFit( rows, values, weights )
{
   let n = rows[0].length, A = [];
   for ( let i = 0; i < n; ++i )
   {
      A.push( new Float64Array( n + 1 ) );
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
      if ( A[i][i] == 0 )
         continue;
      for ( let j = 0; j < n; ++j )
         if ( j != i )
         {
            let f = A[j][i]/A[i][i];
            for ( let c = i; c <= n; ++c )
               A[j][c] -= f*A[i][c];
         }
   }
   return A.map( ( r, i ) => r[i] != 0 ? r[n]/r[i] : 0 );
}

// A kép rácsra osztva: mezőnként a csillagok nélküli középérték.
function hkGrid( plane, W, H, nx, ny )
{
   let out = new Float64Array( nx*ny ), buffer = new Float64Array( 441 );
   for ( let b = 0; b < ny; ++b )
      for ( let a = 0; a < nx; ++a )
      {
         let x0 = Math.floor( a*W/nx ), x1 = Math.floor( ( a + 1 )*W/nx ), y0 = Math.floor( b*H/ny ), y1 = Math.floor( ( b + 1 )*H/ny );
         let dx = Math.max( 1, ( x1 - x0 )/21 ), dy = Math.max( 1, ( y1 - y0 )/21 ), n = 0;
         for ( let y = y0; y < y1 && n < 441; y += dy )
            for ( let x = x0; x < x1 && n < 441; x += dx )
               buffer[n++] = plane[Math.floor( y )*W + Math.floor( x )];
         let s = buffer.slice( 0, n ).sort();
         // A fényes oldalt levágja, különben a sok csillag felhúzná a középértéket.
         for ( let k = 0; k < 3; ++k )
         {
            let m = hkQuantile( s, 0.5 ), d = m - hkQuantile( s, 0.16 ), top = s.length;
            while ( top > 5 && s[top - 1] > m + 2.5*d )
               --top;
            if ( top == s.length )
               break;
            s = s.slice( 0, top );
         }
         // A középső értékek átlaga: 8 bites képnél finomabb a mediánnál.
         let i0 = Math.floor( 0.25*s.length ), i1 = Math.max( i0 + 1, Math.ceil( 0.75*s.length ) ), t = 0;
         for ( let i = i0; i < i1; ++i )
            t += s[i];
         out[b*nx + a] = t/( i1 - i0 );
      }
   return out;
}

// Zaj a szomszédos képpontok különbségéből, a megadott mezőkön. step: ekkora tömbök átlagai között mér.
function hkNoise( plane, W, H, cells, step )
{
   let list = [];
   let at = step == 1 ? ( x, y ) => plane[y*W + x] : ( x, y ) => {
      let s = 0;
      for ( let j = 0; j < step; ++j )
         for ( let i = 0; i < step; ++i )
            s += plane[( y + j )*W + x + i];
      return s/step/step;
   };
   for ( let c of cells )
   {
      let n = step == 1 ? 10 : 2, sx = ( c.x1 - c.x0 - 3*step )/n, sy = ( c.y1 - c.y0 - 3*step )/n;
      if ( sx < 1 || sy < 1 )
         continue;
      for ( let j = 0; j < n; ++j )
         for ( let i = 0; i < n; ++i )
         {
            let x = Math.floor( c.x0 + step + i*sx ), y = Math.floor( c.y0 + step + j*sy );
            list.push( ( at( x - step, y - step ) + at( x + step, y - step ) + at( x - step, y + step ) + at( x + step, y + step )
                         - 2*( at( x - step, y ) + at( x + step, y ) + at( x, y - step ) + at( x, y + step ) ) + 4*at( x, y ) )/6 );
         }
   }
   return list.length > 20 ? hkMad( list, 0 ) : 0;
}

// ---------------------------------------------------------------------------
// CSILLAGOK
// ---------------------------------------------------------------------------

// Egy csillag mérete és alakja, súlyozott nyomatékokból.
function hkStarShape( plane, W, H, x, y, back )
{
   let cx = x, cy = y, wxx = 3, wyy = 3, wxy = 0, sxx = 0, syy = 0, sxy = 0, flux = 0;
   for ( let k = 0; k < 12; ++k )
   {
      let R = Math.min( 24, Math.ceil( 3.5*Math.sqrt( Math.max( wxx, wyy ) ) ) + 1 ), det = wxx*wyy - wxy*wxy;
      if ( !( det > 0 ) || cx < R + 1 || cy < R + 1 || cx > W - R - 2 || cy > H - R - 2 )
         return null;
      let s = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0, X = Math.round( cx ), Y = Math.round( cy );
      for ( let j = -R; j <= R; ++j )
         for ( let i = -R; i <= R; ++i )
         {
            let dx = X + i - cx, dy = Y + j - cy, e = ( wyy*dx*dx - 2*wxy*dx*dy + wxx*dy*dy )/det;
            if ( e > 16 )
               continue;
            let v = ( plane[( Y + j )*W + X + i] - back )*Math.exp( -0.5*e );
            s += v;
            mx += v*dx;
            my += v*dy;
            xx += v*dx*dx;
            yy += v*dy*dy;
            xy += v*dx*dy;
         }
      if ( !( s > 0 ) )
         return null;
      mx /= s;
      my /= s;
      cx += mx;
      cy += my;
      if ( Math.hypot( cx - x, cy - y ) > 2.5 )
         return null;
      xx = xx/s - mx*mx;
      yy = yy/s - my*my;
      xy = xy/s - mx*my;
      // A súlyozás összehúzza a csillagot; Gauss-alaknál ez pontosan visszaszámolható: a mért mátrix inverze a két inverz összege.
      let d = xx*yy - xy*xy;
      if ( !( d > 0 ) )
         return null;
      let a = yy/d - wyy/det, b = xx/d - wxx/det, c = -xy/d + wxy/det, q = a*b - c*c;
      if ( !( q > 0 ) || !( a > 0 ) )
         return null;
      sxx = b/q;
      syy = a/q;
      sxy = -c/q;
      if ( sxx > 150 || syy > 150 )
         return null;
      let change = Math.abs( sxx - wxx ) + Math.abs( syy - wyy ) + Math.abs( sxy - wxy );
      wxx = sxx;
      wyy = syy;
      wxy = sxy;
      flux = s;
      if ( change < 0.01*( sxx + syy ) )
         break;
   }
   let t = ( sxx + syy )/2, r = Math.hypot( ( sxx - syy )/2, sxy ), big = t + r, small = t - r;
   if ( !( small > 0 ) )
      return null;
   return { x: cx, y: cy, fwhm: 2.3548*Math.sqrt( Math.sqrt( big*small ) ), ecc: Math.sqrt( 1 - small/big ), angle: 0.5*Math.atan2( 2*sxy, sxx - syy ), flux: flux };
}

// A fényes és halvány csillagokat is megkeresi, majd a 3x3-as képrészek mindegyikéből a legjobban mérhetőket veszi.
function hkStars( plane, W, H, grid, nx, ny, sigma, white )
{
   let found = [], limit = 10*Math.max( sigma, 1.0e-9 ), flat = 0;
   for ( let y = 8; y < H - 8; ++y )
   {
      let b = Math.min( ny - 1, Math.floor( y*ny/H ) )*nx;
      for ( let x = 8, i = y*W + 8; x < W - 8; ++x, ++i )
      {
         let v = plane[i], back = grid[b + Math.min( nx - 1, Math.floor( x*nx/W ) )];
         if ( !( v > back + limit ) || v < plane[i - 1] || v < plane[i + 1] || v < plane[i - W] || v < plane[i + W] || v < plane[i - W - 1] || v < plane[i - W + 1] || v < plane[i + W - 1] || v < plane[i + W + 1] )
            continue;
         // Azonos csúcsértéknél csak az első számít.
         if ( v == plane[i - 1] || v == plane[i - W] || v == plane[i - W - 1] || v == plane[i - W + 1] )
            continue;
         // Forró képpont: a szomszédai alig emelkednek ki.
         if ( ( plane[i - 1] + plane[i + 1] + plane[i - W] + plane[i + W] )/4 - back < 0.15*( v - back ) )
            continue;
         let top = true;
         for ( let j = -4; top && j <= 4; ++j )
            for ( let k = -4; k <= 4; ++k )
               if ( plane[i + j*W + k] > v )
               {
                  top = false;
                  break;
               }
         // Köd élén a mező középértéke nem elég: a közvetlen környezetéből is ki kell emelkednie, minden irányban.
         // A nagy, telített csillagot csak távolabbról lehet így ellenőrizni, ott viszont sokkal fényesebb a környezeténél.
         let stands = ( r, need ) => {
            let n = 0;
            for ( let k = 0; k < 12; ++k )
            {
               let X = Math.min( W - 1, Math.max( 0, Math.round( x + r*Math.cos( k*Math.PI/6 ) ) ) ), Y = Math.min( H - 1, Math.max( 0, Math.round( y + r*Math.sin( k*Math.PI/6 ) ) ) );
               if ( v - plane[Y*W + X] < need )
                  ++n;
            }
            return n <= 4;
         };
         top = top && ( stands( 8, 0.6*limit ) || stands( 24, Math.max( 2.5*limit, 0.4*( white - back ) ) ) );
         if ( top )
            found.push( { x: x, y: y, back: back, peak: v, zone: Math.min( 2, Math.floor( 3*y/H ) )*3 + Math.min( 2, Math.floor( 3*x/W ) ) } );
      }
   }
   let total = found.length, out = [];
   for ( let z = 0; z < 9; ++z )
   {
      let q = found.filter( s => s.zone == z ).sort( ( p, r ) => r.peak - p.peak ), n = 0;
      for ( let s of q )
      {
         if ( n >= 120 )
            break;
         if ( s.peak >= white )
         {
            ++flat;
            continue;
         }
         // Helyi háttér: a csillag körüli gyűrű középértéke.
         let ring = [];
         for ( let k = 0; k < 32; ++k )
         {
            let X = Math.round( s.x + 14*Math.cos( k*Math.PI/16 ) ), Y = Math.round( s.y + 14*Math.sin( k*Math.PI/16 ) );
            if ( X >= 0 && Y >= 0 && X < W && Y < H )
               ring.push( plane[Y*W + X] );
         }
         let back = hkQuantile( hkSorted( ring ), 0.4 );
         if ( s.peak - back < limit )
            continue;
         let m = hkStarShape( plane, W, H, s.x, s.y, back );
         if ( m == null || m.fwhm < 1.2 || m.fwhm > 20 )
            continue;
         m.peak = s.peak;
         m.back = back;
         m.zone = z;
         out.push( m );
         ++n;
      }
   }
   // A galaxisok és a ködcsomók nagyobbak a csillagoknál, a zajtüskék kisebbek.
   if ( out.length > 10 )
   {
      let m = hkMedian( out.map( s => s.fwhm ) );
      out = out.filter( s => s.fwhm > 0.5*m && s.fwhm < 1.9*m );
   }
   let zones = new Array( 9 ).fill( 0 );
   for ( let s of found )
      ++zones[s.zone];
   return { total: total, white: flat, list: out, zones: zones, found: found };
}

// A csillagok által fedett terület a kép arányában. Minden csillagnál kifelé haladó gyűrűkkel nézi, hol simul bele a környezetébe,
// és meddig világosabb nála láthatóan (20 a 255-ből). A köd élei így nem számítanak csillagnak.
function hkStarArea( plane, W, H, found, view )
{
   let mark = new Uint8Array( W*H ), n = 0, R = Math.max( 20, Math.round( Math.min( W, H )/40 ) );
   for ( let s of found )
   {
      let level = [ view( s.peak ) ], ring = r => {
         let q = [], m = Math.min( 32, 8 + 4*r );
         for ( let k = 0; k < m; ++k )
         {
            let x = Math.round( s.x + r*Math.cos( 2*k*Math.PI/m ) ), y = Math.round( s.y + r*Math.sin( 2*k*Math.PI/m ) );
            if ( x >= 0 && y >= 0 && x < W && y < H )
               q.push( plane[y*W + x] );
         }
         return q.length ? view( hkQuantile( hkSorted( q ), 0.4 ) ) : level[level.length - 1];
      };
      let base = null;
      for ( let r = 1; r <= R; ++r )
      {
         level.push( ring( r ) );
         let near = Math.floor( r/1.5 );
         if ( r > 4 && level[near] - level[r] < 3 )
         {
            base = level[r];
            break;
         }
      }
      if ( base === null )
         base = level[R];
      let r = level.findIndex( v => v - base < 20 );
      if ( r < 1 )
         continue;
      // A határ két gyűrű közé esik.
      let edge = r - 1 + ( level[r - 1] - base - 20 )/Math.max( 1, level[r - 1] - level[r] ), E = Math.ceil( edge );
      // Nagy, de alig kiemelkedő folt: ködcsomó, nem csillag.
      if ( level[0] - base < 20 + 2*edge )
         continue;
      for ( let y = Math.max( 0, s.y - E ); y <= Math.min( H - 1, s.y + E ); ++y )
         for ( let x = Math.max( 0, s.x - E ); x <= Math.min( W - 1, s.x + E ); ++x )
            if ( !mark[y*W + x] && Math.hypot( x - s.x, y - s.y ) <= edge )
            {
               mark[y*W + x] = 1;
               ++n;
            }
   }
   return n/( W*H );
}

// ---------------------------------------------------------------------------
// MÉRÉS
// ---------------------------------------------------------------------------

// Lineáris képnél a mérés is nyújtott képen értelmes: azt nézi, ami a képernyőn látszana. Kész képnél nem változtat.
function hkView( median, mad )
{
   let c = Math.min( Math.max( median - 2.8*mad, 0 ), 1 ), m = hkMtf( 0.20, Math.max( median - c, 1.0e-7 )/( 1 - c ) );
   return v => 255*hkMtf( m, ( v - c )/( 1 - c ) );
}

// read( k ) egy színcsatornát ad vissza (Float32Array). kind: "auto", "nyers", "kesz"; target: "auto", "kicsi", "kod", "kitolt".
function hkAnalyse( W, H, C, read, kind, target, progress )
{
   let M = { w: W, h: H, c: C, csatorna: [] }, lum = null;
   let nx = Math.round( 54*Math.sqrt( W/H ) ), ny = Math.round( 54*Math.sqrt( H/W ) ), grids = [];
   let say = progress || ( () => {} );
   for ( let k = 0; k < C; ++k )
   {
      say( 0.3*k/C );
      let p = read( k ), N = W*H, zero = 0, one = 0, max = 0, min = 1, sample = [], step = Math.max( 1, Math.floor( N/200000 ) );
      for ( let i = 0; i < N; ++i )
      {
         let v = p[i];
         if ( v <= 0 )
            ++zero;
         if ( v >= 0.999 )
            ++one;
         if ( v > max )
            max = v;
         if ( v < min )
            min = v;
      }
      for ( let i = 0; i < N; i += step )
         sample.push( p[i] );
      let m = hkMedian( sample );
      M.csatorna.push( { med: m, mad: hkMad( sample, m ), nulla: zero/N, feher: one/N, min: min, max: max } );
      grids.push( hkGrid( p, W, H, nx, ny ) );
      if ( C == 1 )
         lum = p;
      else
      {
         lum = lum || new Float32Array( N );
         for ( let i = 0; i < N; ++i )
            lum[i] += p[i]/C;
      }
   }
   let med = M.csatorna.reduce( ( s, c ) => s + c.med, 0 )/C, mad = M.csatorna.reduce( ( s, c ) => s + c.mad, 0 )/C;
   // A nyújtatlan kép háttere nagyon sötét, vagy ha az égháttér világos, akkor a szórása nagyon kicsi hozzá képest.
   M.becsles = med < 0.03 || med < 0.5 && mad < 0.03*med ? "nyers" : "kesz";
   M.kind = kind == "auto" ? M.becsles : kind;
   M.linear = M.kind == "nyers";
   M.target = target;

   // A látható fényesség 0-255 között. Nyers képnél csatornánként külön nyújtva, mert a színe még nincs kalibrálva.
   let views = M.csatorna.map( c => M.linear ? hkView( c.med, c.mad ) : v => 255*v );
   let shown = grids.map( ( g, k ) => Array.from( g, views[k] ) ), grid = new Float64Array( nx*ny ), cells = [];
   for ( let b = 0; b < ny; ++b )
      for ( let a = 0; a < nx; ++a )
      {
         let i = b*nx + a, x = 2*( a + 0.5 )/nx - 1, y = 2*( b + 0.5 )/ny - 1;
         grid[i] = grids.reduce( ( s, g ) => s + g[i], 0 )/C;
         cells.push( { a: a, b: b, u: ( a + 0.5 )/nx, v: ( b + 0.5 )/ny, x0: Math.floor( a*W/nx ), x1: Math.floor( ( a + 1 )*W/nx ), y0: Math.floor( b*H/ny ), y1: Math.floor( ( b + 1 )*H/ny ),
                       rgb: shown.map( s => s[i] ), f: shown.reduce( ( s, g ) => s + g[i], 0 )/C, row: [ 1, x, y, x*x, x*y, y*y, ( x*x + y*y )*( x*x + y*y )/4 ] } );
      }
   M.nx = nx;
   M.ny = ny;
   M.cells = cells;

   // Háttérfelület. Kis célpontnál szinte minden háttér; ködnél az alsó burkoló kell, mert a köd csak világosít.
   let surface = low => {
      let weights = cells.map( () => 1 ), rest = null, spread = 0, f = null;
      for ( let k = 0; k < 40; ++k )
      {
         f = hkFit( cells.map( c => c.row ), cells.map( c => c.f ), weights );
         rest = cells.map( c => c.f - c.row.reduce( ( s, q, j ) => s + q*f[j], 0 ) );
         spread = Math.max( 0.25, 1.4826*hkMedian( rest.filter( d => !low || d < 0 ).map( Math.abs ) ) );
         weights = rest.map( d => low ? ( d > 0 ? 0.05/( 1 + d/spread ) : 1 ) : 1/( 1 + d*d/( 4*spread*spread ) ) );
      }
      return { f: f, rest: rest, spread: spread, out: rest.filter( d => d > Math.max( 4*spread, 4 ) ).length/rest.length };
   };
   let S = surface( false );
   // Ha a háttér egyáltalán nem sima, akkor köd tölti ki a képet, és nem lehet biztosan szétválasztani a gradienstől.
   M.kitolt = target == "kitolt" || ( target == "auto" || target == "kod" ) && S.spread > 5;
   if ( target == "kod" || M.kitolt || target == "auto" && S.out > 0.12 )
      S = surface( true );
   cells.forEach( ( c, i ) => {
      c.s = c.f - S.rest[i];
      c.d = S.rest[i];
      c.hatter = S.rest[i] < Math.max( 3*S.spread, 3 );
   } );
   // A célpont szomszédai is a célponthoz számítanak, mert a halvány széle még oda ér.
   let core = new Set;
   cells.forEach( ( c, i ) => {
      if ( S.rest[i] > Math.max( 5*S.spread, 6 ) )
         core.add( i );
   } );
   cells.forEach( ( c, i ) => {
      let n = 0;
      for ( let q = -1; q <= 1; ++q )
         for ( let p = -1; p <= 1; ++p )
            if ( c.a + p >= 0 && c.a + p < nx && core.has( i + q*nx + p ) )
               ++n;
      c.targy = core.has( i ) && n > 2;
      if ( n > 1 )
         c.hatter = false;
   } );
   let back = cells.filter( c => c.hatter );
   if ( back.length < 40 )
   {
      back = cells.slice().sort( ( p, r ) => p.f - r.f ).slice( 0, Math.max( 40, Math.round( 0.15*cells.length ) ) );
      cells.forEach( c => { c.hatter = false; } );
      back.forEach( c => { c.hatter = true; } );
   }
   let object = cells.filter( c => c.targy );
   M.hatter = back.length/cells.length;
   M.targy = object.length/cells.length;
   M.szint = hkMedian( back.map( c => c.f ) );

   // Gradiens: a háttérfelület terjedelme; iránya a sík részből, a sarkok a közepéhez képest.
   let s = back.map( c => c.s );
   M.gradiens = hkRange( s, 0.02, 0.98 );
   let plane = hkFit( back.map( c => c.row.slice( 0, 3 ) ), back.map( c => c.s ), back.map( () => 1 ) );
   M.lejt = { x: plane[1], y: plane[2], nagy: 2*Math.hypot( plane[1], plane[2] ) };
   let at = ( x, y ) => [ 1, x, y, x*x, x*y, y*y, ( x*x + y*y )*( x*x + y*y )/4 ].reduce( ( t, q, j ) => t + q*S.f[j], 0 );
   let zone = ( x, y ) => {
      let q = back.filter( c => Math.abs( 2*c.u - 1 - x ) < 0.22 && Math.abs( 2*c.v - 1 - y ) < 0.22 );
      return q.length > 3 ? hkMedian( q.map( c => c.f ) ) : null;
   };
   M.sarok = [ [ -0.85, -0.85 ], [ 0.85, -0.85 ], [ -0.85, 0.85 ], [ 0.85, 0.85 ] ].map( p => zone( p[0], p[1] ) );
   M.kozep = at( 0, 0 );
   M.szel = [ [ -0.85, -0.85 ], [ 0.85, -0.85 ], [ -0.85, 0.85 ], [ 0.85, 0.85 ] ].reduce( ( t, p ) => t + at( p[0], p[1] )/4, 0 ) - M.kozep;

   // Foltosság: ami a sima felület után marad, mezőnként simítva, hogy ne a zajt mérje.
   let smooth = value => back.map( c => {
      let t = 0, n = 0;
      for ( let q = -1; q <= 1; ++q )
         for ( let p = -1; p <= 1; ++p )
         {
            let a = c.a + p, b = c.b + q;
            if ( a >= 0 && b >= 0 && a < nx && b < ny && cells[b*nx + a].hatter )
            {
               t += value( cells[b*nx + a] );
               ++n;
            }
         }
      return t/n;
   } );
   let rest = smooth( c => c.d );
   M.folt = hkRange( rest, 0.05, 0.95 );
   M.sotet = { ertek: 0, u: 0, v: 0 };
   let middle = hkMedian( rest );
   rest.forEach( ( d, i ) => {
      // A legszélső mezők nem számítanak, ott az összeadás széle is lehet.
      if ( d - middle < M.sotet.ertek && back[i].a > 1 && back[i].b > 1 && back[i].a < nx - 2 && back[i].b < ny - 2 )
         M.sotet = { ertek: d - middle, u: back[i].u, v: back[i].v };
   } );

   // Sötét udvar: a célpont közvetlen környezete a távolabbi háttérhez képest, nyolc irányban.
   M.udvar = null;
   if ( !M.kitolt && object.length > 5 )
   {
      let ou = object.reduce( ( t, c ) => t + c.a, 0 )/object.length, ov = object.reduce( ( t, c ) => t + c.b, 0 )/object.length, sides = [ [], [], [], [], [], [], [], [] ];
      back.forEach( ( c, i ) => {
         let d = object.reduce( ( t, o ) => Math.min( t, Math.hypot( o.a - c.a, o.b - c.b ) ), 1.0e9 );
         if ( d < 5.5 )
            sides[Math.floor( ( Math.atan2( c.b - ov, c.a - ou )/Math.PI + 1 )*4 + 0.5 )%8].push( rest[i] - middle );
      } );
      let v = sides.filter( q => q.length > 2 ).map( hkMedian );
      if ( v.length > 3 )
         M.udvar = { ertek: hkMedian( v ), legsotetebb: Math.min( ...v ), db: v.filter( q => q < -2 ).length };
   }

   // Szín a háttérben: eltolódás, és helyről helyre változás.
   if ( C >= 3 )
   {
      let g = k => hkMedian( back.map( c => c.rgb[k] ) ), rgb = [ g( 0 ), g( 1 ), g( 2 ) ], mean = ( rgb[0] + rgb[1] + rgb[2] )/3;
      M.hatterszin = rgb.map( v => v - mean );
      let rg = smooth( c => c.rgb[0] - c.rgb[1] ), bg = smooth( c => c.rgb[2] - c.rgb[1] );
      M.szinfolt = Math.max( hkRange( rg, 0.05, 0.95 ), hkRange( bg, 0.05, 0.95 ) );
      let u = hkMedian( rg ), v = hkMedian( bg );
      M.szines = rg.filter( ( q, i ) => Math.max( Math.abs( q - u ), Math.abs( bg[i] - v ), Math.abs( q - u - bg[i] + v ) ) > 4 ).length/rg.length;
      if ( object.length > 5 )
      {
         let chroma = object.map( c => {
            let q = c.rgb.map( ( v, k ) => v - rgb[k] + mean ), top = Math.max( ...q );
            return top > 0 ? ( top - Math.min( ...q ) )/top : 0;
         } );
         M.targyszin = hkMedian( chroma );
         let part = f => object.filter( c => f( c.rgb[0] - rgb[0], c.rgb[1] - rgb[1], c.rgb[2] - rgb[2] ) ).length/object.length;
         M.zold = part( ( r, g, b ) => g > 1.06*Math.max( r, b ) + 2 );
         M.lila = part( ( r, g, b ) => Math.min( r, b ) > 1.10*g + 3 );
      }
   }

   // Zaj a háttér mezőin, a látható fényességben is.
   say( 0.35 );
   let sigma = hkNoise( lum, W, H, back, 1 ), level = hkMedian( back.map( c => grid[c.b*nx + c.a] ) );
   let lumView = M.linear ? hkView( med, mad ) : v => 255*v, slope = ( lumView( level + 0.5*sigma ) - lumView( level - 0.5*sigma ) )/Math.max( sigma, 1.0e-12 );
   M.legsotetebb = hkQuantile( hkSorted( cells.map( c => c.f ) ), 0.05 );
   M.sigma = sigma;
   M.szintNyers = level;
   M.zaj = sigma*slope;
   M.durva = hkNoise( lum, W, H, back, 8 )*slope;
   if ( object.length > 5 )
   {
      // Beégett rész: nemcsak a csillagok, hanem egész mezők fehérek.
      M.beegett = object.filter( c => Math.max( ...c.rgb ) >= 250 ).length/object.length;
   }
   if ( object.length > 5 && sigma > 0 )
   {
      let strong = hkSorted( object.map( c => grid[c.b*nx + c.a] - level - ( c.s - M.szint )/Math.max( slope, 1.0e-12 ) ) );
      M.jel = hkQuantile( strong, 0.95 )/Math.max( sigma, 1.0e-12 );
      M.jelKozep = hkQuantile( strong, 0.5 )/Math.max( sigma, 1.0e-12 );
   }

   // Csíkozás: a sorok és az oszlopok középértéke a szomszédaikhoz képest.
   say( 0.45 );
   let stripes = vertical => {
      let n = vertical ? W : H, m = vertical ? H : W, line = new Float64Array( n ), step = Math.max( 1, Math.floor( m/900 ) );
      for ( let i = 0; i < n; ++i )
      {
         let q = [];
         for ( let j = Math.floor( step/2 ); j < m; j += step )
         {
            let x = vertical ? i : j, y = vertical ? j : i, c = Math.min( ny - 1, Math.floor( y*ny/H ) )*nx + Math.min( nx - 1, Math.floor( x*nx/W ) );
            if ( cells[c].hatter )
               q.push( lum[y*W + x] - grid[c] );
         }
         line[i] = q.length > 60 ? hkMedian( q ) : NaN;
      }
      let d = [];
      for ( let i = 15; i < n - 15; ++i )
      {
         let q = [];
         for ( let j = -15; j <= 15; ++j )
            if ( !isNaN( line[i + j] ) )
               q.push( line[i + j] );
         if ( !isNaN( line[i] ) && q.length > 20 )
            d.push( line[i] - hkMedian( q ) );
      }
      return d.length > 50 ? hkMad( d, 0 ) : 0;
   };
   let sor = stripes( false ), oszlop = stripes( true );
   M.csik = { sor: sor*slope, oszlop: oszlop*slope, arany: Math.max( sor, oszlop )/Math.max( sigma, 1.0e-12 ) };

   // Az összeadás széle: meddig tér el a zaj vagy a fényesség a beljebb lévő résztől.
   M.szele = [ 0, 1, 2, 3 ].map( side => {
      let n = side < 2 ? W : H, m = side < 2 ? H : W, limit = Math.floor( 0.06*n );
      let strip = d => {
         let q = [], step = Math.max( 1, Math.floor( m/600 ) ), e = [];
         for ( let j = 2; j < m - 2; j += step )
         {
            let p = side == 0 ? j*W + d : side == 1 ? j*W + W - 1 - d : side == 2 ? d*W + j : ( H - 1 - d )*W + j, o = side < 2 ? W : 1;
            q.push( lum[p] );
            e.push( ( lum[p] - lum[p + o] )/1.4142 );
         }
         return { f: hkMedian( q ), z: hkMad( e, 0 ) };
      };
      let inner = [], depth = 0;
      for ( let d = limit; d < 1.5*limit; d += Math.max( 1, Math.floor( limit/30 ) ) )
         inner.push( strip( d ) );
      let z = hkMedian( inner.map( q => q.z ) ), jump = Math.max( 1.2*sigma, 6*hkMad( inner.map( q => q.f ) ) );
      // Kívülről befelé: az összeadás széle hirtelen ugrás, a gradiens lassú változás.
      let list = [];
      for ( let d = 0; d < limit; ++d )
         list.push( strip( d ) );
      for ( let d = 0; d + 6 < limit; ++d )
         if ( list[d].z > 1.5*z || z > 0 && list[d].z < 0.3*z || Math.abs( list[d].f - list[d + 6].f ) > jump )
            depth = d + 1;
      return depth;
   } );

   say( 0.6 );
   let white = M.linear ? 0.90*Math.max( ...M.csatorna.map( c => c.max ) ) : 0.97, stars = hkStars( lum, W, H, grid, nx, ny, Math.max( sigma, M.linear ? 0 : 0.004 ), white );
   M.csillag = { osszes: stars.total, reszek: stars.zones, feher: stars.white, lista: stars.list, terulet: hkStarArea( lum, W, H, stars.found, lumView ) };
   let list = stars.list;
   if ( list.length >= 20 )
   {
      M.csillag.fwhm = hkMedian( list.map( q => q.fwhm ) );
      M.csillag.ecc = hkMedian( list.map( q => q.ecc ) );
      let zones = [];
      for ( let z = 0; z < 9; ++z )
      {
         let q = list.filter( p => p.zone == z );
         zones.push( q.length >= 6 ? { n: q.length, fwhm: hkMedian( q.map( p => p.fwhm ) ), ecc: hkMedian( q.map( p => p.ecc ) ) } : null );
      }
      M.csillag.zonak = zones;
      // Egyirányú megnyúlás: követési hiba. Sugárirányú vagy érintőleges: optika.
      let long = list.filter( q => q.ecc > 0.35 ), sum = f => long.reduce( ( t, q ) => t + f( q ), 0 )/Math.max( 1, long.length );
      M.csillag.irany = long.length > 10 ? { egy: Math.hypot( sum( q => Math.cos( 2*q.angle ) ), sum( q => Math.sin( 2*q.angle ) ) ), szog: 0.5*Math.atan2( sum( q => Math.sin( 2*q.angle ) ), sum( q => Math.cos( 2*q.angle ) ) ),
         sugar: sum( q => Math.cos( 2*( q.angle - Math.atan2( q.y - H/2, q.x - W/2 ) ) ) ) } : null;
      // Sötét gyűrű a csillag körül: túlzott élesítés.
      let ring = ( q, r ) => {
         let v = [];
         for ( let k = 0; k < 24; ++k )
         {
            let x = Math.round( q.x + r*Math.cos( k*Math.PI/12 ) ), y = Math.round( q.y + r*Math.sin( k*Math.PI/12 ) );
            if ( x >= 0 && y >= 0 && x < W && y < H )
               v.push( lum[y*W + x] );
         }
         return v.length ? hkMedian( v ) : 0;
      };
      let depth = list.map( q => {
         let far = ring( q, 4.5*q.fwhm ), near = Math.min( ring( q, 1.3*q.fwhm ), ring( q, 1.7*q.fwhm ), ring( q, 2.1*q.fwhm ) );
         return ( far - near )*slope;
      } );
      M.csillag.gyuru = hkMedian( depth );
   }

   // Második kör: csatornánkénti zaj és a csillagok színe.
   say( 0.8 );
   let colors = list.map( () => [] );
   for ( let k = 0; k < C; ++k )
   {
      let p = C == 1 ? lum : read( k ), c = M.csatorna[k];
      c.sigma = C == 1 ? sigma : hkNoise( p, W, H, back, 1 );
      c.hatter = hkMedian( back.map( q => grids[k][q.b*nx + q.a] ) );
      if ( C >= 3 )
         list.forEach( ( q, i ) => {
            let t = 0, n = 0, R = Math.max( 1, Math.round( 0.6*q.fwhm ) ), X = Math.round( q.x ), Y = Math.round( q.y );
            for ( let j = -R; j <= R; ++j )
               for ( let e = -R; e <= R; ++e )
                  if ( X + e >= 0 && Y + j >= 0 && X + e < W && Y + j < H )
                  {
                     t += p[( Y + j )*W + X + e];
                     ++n;
                  }
            colors[i].push( Math.max( 0, t/n - c.hatter ) );
         } );
   }
   if ( C >= 3 && list.length >= 20 && !M.linear )
   {
      M.csillag.szin = hkMedian( colors.map( q => Math.max( ...q ) > 0 ? ( Math.max( ...q ) - Math.min( ...q ) )/Math.max( ...q ) : 0 ) );
      M.csillag.lila = colors.filter( q => Math.min( q[0], q[2] ) > 1.08*q[1] ).length/list.length;
      M.csillag.zold = colors.filter( q => q[1] > 1.08*Math.max( q[0], q[2] ) ).length/list.length;
   }
   M.nezet = views;
   M.nezetFeny = lumView;
   say( 1 );
   return M;
}

// ---------------------------------------------------------------------------
// ÉRTÉKELÉS
// ---------------------------------------------------------------------------

function hkNumber( v, n )
{
   let s = v.toFixed( n === undefined ? 1 : n );
   return hkLang == "hu" ? s.replace( ".", "," ) : s;
}

function hkPercent( v )
{
   let p = 100*v;
   return hkNumber( p, p > 0 && p < 0.1 ? 3 : p < 10 ? 1 : 0 ) + "%";
}

// Merre van a képen: u jobbra, v lefelé nő.
function hkPlace( x, y )
{
   let h = x < -0.35 ? L( "bal", "left" ) : x > 0.35 ? L( "jobb", "right" ) : "", v = y < -0.35 ? L( "felső", "top" ) : y > 0.35 ? L( "alsó", "bottom" ) : "";
   if ( h && v )
      return hkLang == "hu" ? h + " " + v : v + " " + h;
   return h || v || L( "középső", "middle" );
}

function hkTone( rgb )
{
   let m = ( rgb[0] + rgb[1] + rgb[2] )/3, d = rgb.map( v => v - m ), k = d.map( Math.abs ).indexOf( Math.max( ...d.map( Math.abs ) ) );
   return d[k] > 0 ? [ L( "vöröses", "reddish" ), L( "zöldes", "greenish" ), L( "kékes", "bluish" ) ][k] : [ L( "türkizes", "cyan" ), L( "lilás", "purplish" ), L( "sárgás", "yellowish" ) ][k];
}

// Minden pont: mit mért, milyen jó (0 jó, 1 figyelni kell rá, 2 gond, -1 csak adat), mit jelent, mit lehet tenni.
function hkJudge( M, info )
{
   let out = [], raw = M.linear, color = M.c >= 3, st = M.csillag;
   let add = ( id, name, value, rate, text, tip ) => out.push( { id: id, nev: name, ertek: value, jegy: rate, szoveg: text, tanacs: rate > 0 && tip ? tip : "" } );
   let rate = ( v, a, b ) => v < a ? 0 : v < b ? 1 : 2;
   let unsure = L( " Itt viszont a köd szinte az egész képet kitölti, ezért ez a mérés bizonytalan: a köd fényét is gradiensnek nézheti.", " But nebulosity fills almost the whole image here, so this measurement is uncertain: it may take nebulosity for a gradient." );

   if ( raw && M.c == 1 && info.bayer )
      add( "bayer", L( "Színes kamera", "Color camera" ), info.bayer, 2, L( "A fejléc szerint ez színes kamera képe, de még nincs színesre alakítva (debayer).", "According to the header this is from a color camera, but it has not been debayered yet." ),
           L( "Előbb alakítsd színessé (Debayer), vagy a WBPP-ben jelöld színesnek.", "Debayer it first, or mark it as color (CFA) in WBPP." ) );

   // --- Háttér ---
   if ( !raw )
   {
      let v = M.kitolt ? M.legsotetebb : M.szint, bad = v < 10 || v > 75 ? 2 : v < 18 || v > 50 ? 1 : 0;
      add( "szint", L( "Háttér fényessége", "Background brightness" ), hkNumber( v, 0 ) + " / 255", bad,
           v < 18 ? L( "A háttér nagyon sötét. A halvány részek elveszhetnek benne.", "The background is very dark. Faint parts may be lost in it." )
                  : v > 50 ? L( "A háttér világos, a kép ettől fátyolosnak hathat.", "The background is bright, which can make the image look hazy." )
                  : L( "Sötét, de nem fekete, ez így jó.", "Dark but not black, which is right." ),
           v < 18 ? L( "Nyújtásnál válassz világosabb változatot, vagy a végső kontraszt legyen enyhébb.", "Choose a brighter stretch, or a milder final contrast." )
                  : L( "Nyújtásnál válassz sötétebb változatot, vagy erősítsd a végső kontrasztot.", "Choose a darker stretch, or a stronger final contrast." ) );
   }
   let g = M.gradiens, slope = M.lejt.nagy, radial = Math.abs( M.szel );
   if ( M.kitolt )
   {
      let c = M.sarok.filter( v => v != null );
      g = c.length > 1 ? Math.max( ...c ) - Math.min( ...c ) : M.gradiens;
   }
   let kind = M.kitolt ? L( "A legfényesebb és a legsötétebb sarok háttere ennyivel tér el egymástól.", "This is the difference between the backgrounds of the brightest and the darkest corner." )
      : g < ( raw ? 6 : 4 ) ? L( "A háttér egyenletes.", "The background is even." )
      : radial > 1.3*slope ? ( M.szel < 0 ? L( "A sarkok sötétebbek a középnél. Ez többnyire vignettálás, vagyis a flat nem korrigált teljesen, de a célpont körüli fátyol is okozhatja.", "The corners are darker than the middle. This is usually vignetting, so the flat did not correct fully, but a glow around the target can also cause it." )
                                          : L( "A sarkok világosabbak a középnél. Ezt gyakran túlkorrigáló flat okozza.", "The corners are brighter than the middle. This is often caused by an overcorrecting flat." ) )
      : L( "A háttér egyenletesen világosodik a kép %1 széle felé. Ez tipikusan fényszennyezés vagy a Hold fénye.", "The background brightens steadily toward the %1 side of the image. This is typical of light pollution or moonlight.", hkPlace( M.lejt.x/Math.max( slope/2, 1.0e-9 ), M.lejt.y/Math.max( slope/2, 1.0e-9 ) ) );
   add( "gradiens", L( "Gradiens", "Gradient" ), hkNumber( g ) + " / 255", M.kitolt ? Math.min( 1, rate( g, 8, 25 ) ) : raw ? rate( g, 6, 30 ) : rate( g, 4, 10 ), kind + ( M.kitolt ? unsure : raw && g >= 6 ? ( g < 30 ? L( " Nyers képen ez megszokott.", " This is normal in an unprocessed image." ) : L( " Nyers képen megszokott a gradiens, de ez az átlagosnál erősebb.", " A gradient is normal in an unprocessed image, but this one is stronger than usual." ) ) : "" ),
        raw ? L( "Távolítsd el még a nyújtás előtt (GradientCorrection vagy DBE), és ellenőrizd a flatet, ha a sarkok sötétek.", "Remove it before the stretch (GradientCorrection or DBE), and check the flat if the corners are dark." )
            : L( "Menj vissza a gradiens eltávolításához, és próbálj erősebb változatot vagy DBE-t. A nyújtás után már nehéz javítani.", "Go back to gradient removal and try a stronger variant or DBE. It is hard to fix after the stretch." ) );
   if ( !M.kitolt )
   {
      let r = raw ? rate( M.folt, 5, 14 ) : rate( M.folt, 4, 10 ), dark = M.sotet.ertek < -5 && r == 0 ? 1 : r;
      add( "folt", L( "Foltok a háttérben", "Patches in the background" ), hkNumber( M.folt ) + " / 255", dark,
           dark ? L( "A háttér helyenként világosabb vagy sötétebb. A legsötétebb hely (%1) a kép %2 részén van. Okozhatja por a flaten, túl erős gradiens-eltávolítás, de valódi halvány por is lehet.", "The background is brighter or darker in places. The darkest spot (%1) is in the %2 part of the image. Dust on the flat or overly strong gradient removal can cause it, but it may also be real faint dust.", hkNumber( M.sotet.ertek ), hkPlace( 2*M.sotet.u - 1, 2*M.sotet.v - 1 ) )
                : L( "Nincs feltűnő világos vagy sötét folt.", "There are no conspicuous bright or dark patches." ),
           L( "Nézd meg a „Kiemelt háttér” nézetet. Ha a folt éles szélű vagy kerek, a flat a gyanús; ha elmosódott, a gradiens eltávolításán érdemes változtatni.", "Look at the “Exaggerated background” view. If the patch is round or has a sharp edge, suspect the flat; if it is diffuse, change the gradient removal." ) );
   }
   if ( M.udvar )
   {
      let v = M.udvar.legsotetebb, bad = raw ? 0 : M.udvar.ertek < -4 ? 2 : M.udvar.ertek < -1.5 || v < -2 ? 1 : 0;
      if ( !raw )
         add( "udvar", L( "Sötét udvar a célpont körül", "Dark halo around the target" ), v < -0.5 ? hkNumber( v ) + " / 255" : L( "nincs", "none" ), bad,
              bad ? L( "A célpont mellett legalább az egyik oldalon sötétebb a háttér, mint távolabb. Ilyenkor a gradiens eltávolítása a halvány külső részekből is elvihetett.", "On at least one side the background next to the target is darker than farther away. Gradient removal may have taken away some of the faint outer parts too." )
                  : L( "A háttér a célpont mellett nem sötétebb számottevően, mint máshol.", "The background next to the target is not noticeably darker than elsewhere." ),
              L( "DBE-nél a célponthoz közeli pontokat töröld, GradientCorrectionnél válassz enyhébb változatot.", "With DBE remove the points close to the target; with GradientCorrection choose a milder variant." ) );
   }
   if ( color && !raw )
   {
      let v = Math.max( ...M.hatterszin.map( Math.abs ) );
      add( "hatterszin", L( "Háttér színe", "Background color" ), v < 1 ? L( "semleges", "neutral" ) : hkTone( M.hatterszin ) + ", " + hkNumber( v ), M.kitolt ? Math.min( 1, rate( v, 4, 10 ) ) : rate( v, 2.5, 7 ),
           v < 2.5 ? L( "A háttér semleges szürke, ez így jó.", "The background is neutral grey, which is right." ) : L( "A háttér egésze %1.", "The background as a whole is %1.", hkTone( M.hatterszin ) ) + ( M.kitolt ? L( " Ha a köd mindenhová elér, ez a köd színe is lehet.", " If nebulosity reaches everywhere, this may be its color." ) : "" ),
           L( "Semlegesítsd a hátteret (BackgroundNeutralization), a mintát valódi, ködmentes háttérről véve.", "Neutralize the background (BackgroundNeutralization), sampling real background without nebulosity." ) );
   }
   if ( color && !M.kitolt )
   {
      if ( raw )
         add( "szinfolt", L( "Színes gradiens", "Color gradient" ), hkNumber( M.szinfolt ) + " / 255", rate( M.szinfolt, 4, 14 ),
              M.szinfolt < 4 ? L( "A háttér színe mindenhol hasonló.", "The background has a similar color everywhere." ) : L( "A háttér színe helyről helyre változik.", "The background color changes from place to place." ),
              L( "Csatornánként is javító gradiens-eltávolítás kell (GradientCorrection, vagy DBE kivonással), a színkalibrálás után nézd meg újra.", "Use a gradient removal that corrects each channel (GradientCorrection, or DBE with subtraction), then check again after color calibration." ) );
      else
         add( "szinfolt", L( "Színfoltok a háttérben", "Color patches in the background" ), hkPercent( M.szines ), rate( M.szines, 0.02, 0.15 ),
              M.szines < 0.02 ? L( "Nincsenek feltűnő színfoltok.", "There are no conspicuous color patches." ) : L( "A háttér ekkora részén látszik elütő szín.", "This much of the background has a color that stands out." ),
              L( "A háttér színességét maszkkal csökkentsd, hogy a célpont színe megmaradjon.", "Reduce the color of the background through a mask, so the target keeps its color." ) );
   }

   // --- Zaj ---
   if ( raw )
   {
      if ( M.jel > 0 )
         add( "jel", L( "A célpont jele a zajhoz képest", "Target signal compared with noise" ), hkNumber( M.jel, 0 ) + " / " + hkNumber( M.jelKozep ), M.jel < 4 ? 2 : M.jel < 12 ? 1 : 0,
              L( "Az első szám a célpont fényes részére, a második az átlagos részére vonatkozik, képpontonként. ", "The first number is for the bright part of the target, the second for its typical part, per pixel. " ) +
              ( M.jel >= 12 ? L( "A fényes részek jól kiemelkednek a zajból.", "The bright parts stand well above the noise." ) : L( "A célpont gyengén emelkedik ki a zajból.", "The target barely rises above the noise." ) ) + ( M.jelKozep < 2 ? L( " A halvány részek a zajban vannak, ezeket csak óvatosan lehet kiemelni.", " The faint parts are within the noise, so bring them out only with care." ) : "" ),
              L( "Több összexpozíció segítene a legtöbbet. Addig erősebb zajszűrés és visszafogottabb nyújtás való hozzá.", "More total exposure would help most. Until then use stronger noise reduction and a more restrained stretch." ) );
      if ( color && M.csatorna.every( c => c.sigma > 0 ) )
      {
         let s = M.csatorna.map( c => c.sigma ), low = Math.min( ...s ), k = s.indexOf( Math.max( ...s ) );
         add( "csatornazaj", L( "Zaj csatornánként (R, G, B)", "Noise by channel (R, G, B)" ), s.map( v => hkNumber( v/low, 2 ) ).join( " : " ), -1,
              L( "A legkisebb zajú csatornához viszonyítva.", "Relative to the cleanest channel." ) + ( s[k] > 1.1*low ? L( " A legzajosabb: %1.", " The noisiest is %1.", "RGB"[k] ) : L( " A három csatorna hasonlóan zajos.", " The three channels are about equally noisy." ) ) + L( " A színkalibrálás ezen még változtat.", " Color calibration will still change this." ) );
      }
   }
   else
   {
      add( "zaj", L( "Szemcsés zaj", "Fine noise" ), hkNumber( M.zaj ) + " / 255", rate( M.zaj, 3, 6 ),
           M.zaj < 3 ? L( "A háttér finom szemcséje nem zavaró.", "The fine grain of the background is not disturbing." ) : L( "A háttér láthatóan szemcsés.", "The background is visibly grainy." ),
           L( "A végső zajszűrésnél válassz erősebbet, de nézd meg, hogy a halvány részletek megmaradnak-e.", "Choose a stronger final noise reduction, but check that faint detail survives." ) );
      if ( !M.kitolt )
         add( "durva", L( "Foltos zaj", "Blotchy noise" ), hkNumber( M.durva ) + " / 255", rate( M.durva, 1.5, 3.5 ),
              M.durva < 1.5 ? L( "A zajszűrés nem hagyott nagyobb pacákat.", "Noise reduction left no larger blotches." ) : L( "Körülbelül 10 képpontos pacák maradtak a háttérben. Ezt a finom zajra dolgozó szűrés szokta hátrahagyni.", "Blotches of about 10 pixels remain in the background. Noise reduction that only works on fine noise tends to leave these." ),
              L( "Még nyújtás előtt szűrj erősebben, mert a végén ez már nehezen tűnik el.", "Use stronger noise reduction before the stretch, because it is hard to remove at the end." ) );
   }
   let band = raw ? M.csik.arany : Math.max( M.csik.sor, M.csik.oszlop );
   if ( !( raw && M.sigma <= 0 ) )
      add( "csik", L( "Csíkozás", "Banding" ), raw ? L( "a zaj %1-a", "%1 of the noise", hkPercent( band ) ) : hkNumber( band ) + " / 255", raw ? rate( band, 0.12, 0.35 ) : rate( band, 0.8, 2 ),
           band < ( raw ? 0.12 : 0.8 ) ? L( "Nincs feltűnő sor- vagy oszlopmintázat.", "There is no conspicuous row or column pattern." )
              : M.csik.sor > 1.5*M.csik.oszlop ? L( "Vízszintes csíkok látszanak.", "Horizontal bands are visible." ) : M.csik.oszlop > 1.5*M.csik.sor ? L( "Függőleges csíkok látszanak.", "Vertical bands are visible." ) : L( "Vízszintes és függőleges csíkok is látszanak.", "Both horizontal and vertical bands are visible." ),
           L( "Dithering a felvételek között és több sötétkép segít. Meglévő képen a CanonBandingReduction script vagy erősebb zajszűrés próbálható.", "Dithering between exposures and more darks help. For an existing image try the CanonBandingReduction script or stronger noise reduction." ) );

   // --- Kifehéredés, kifeketedés, szélek ---
   let zero = Math.max( ...M.csatorna.map( c => c.nulla ) ), one = Math.max( ...M.csatorna.map( c => c.feher ) );
   add( "nulla", L( "Teljesen fekete képpontok", "Completely black pixels" ), hkPercent( zero ), rate( zero, 0.0005, 0.01 ),
        zero < 0.0005 ? L( "Nem veszett el adat a sötét oldalon.", "No data was lost at the dark end." ) : L( "Ezekben a képpontokban nincs adat. Lehet levágott háttér, vagy az összeadás üres széle.", "These pixels hold no data. It may be a clipped background or the empty edge of the stack." ),
        raw ? L( "Ha a széleken vannak, vágd le őket. Ha a háttérben, a kalibrálásnál adj pedesztált (Output pedestal).", "If they are at the edges, crop them. If they are in the background, add an output pedestal during calibration." )
            : L( "Ha nem a széleken vannak, a nyújtásnál vagy a kontrasztnál vedd feljebb a feketepontot.", "If they are not at the edges, raise the black point in the stretch or the contrast step." ) );
   if ( raw )
      add( "feher", L( "Telített képpontok", "Saturated pixels" ), hkPercent( one ), one < 0.0002 ? 0 : 1,
           one < 0.0002 ? L( "Legfeljebb a legfényesebb csillagok közepe telített.", "At most the centers of the brightest stars are saturated." ) : L( "Sok a telített képpont, ezeknek a csillagoknak elveszett a színe.", "Many pixels are saturated, so these stars have lost their color." ),
           L( "Legközelebb készíts néhány rövidebb felvételt is a csillagokhoz vagy a fényes maghoz.", "Next time also take some shorter exposures for the stars or the bright core." ) );
   else if ( M.beegett !== undefined )
      add( "feher", L( "Beégett részek a célponton", "Burnt-out parts of the target" ), hkPercent( M.beegett ), rate( M.beegett, 0.02, 0.10 ),
           M.beegett < 0.02 ? L( "A legfényesebb rész sem égett ki.", "Even the brightest part is not burnt out." ) : L( "A célpont legfényesebb része fehérbe vagy egyetlen színbe fut, ott nincs részlet.", "The brightest part of the target runs into white or a single color, with no detail there." ),
           L( "Erősebb fényesrész-tömörítés (HDR) vagy visszafogottabb nyújtás kell.", "Use stronger highlight compression (HDR) or a more restrained stretch." ) );
   let edge = Math.max( ...M.szele );
   add( "szel", L( "Hibás szélek", "Bad edges" ), edge ? edge + " px" : L( "nincs", "none" ), edge ? 1 : 0,
        edge ? L( "Az összeadás széle eltér a kép többi részétől. Bal: %1, jobb: %2, fent: %3, lent: %4 képpont.", "The edge of the stack differs from the rest. Left: %1, right: %2, top: %3, bottom: %4 pixels.", ...M.szele ) : L( "A kép szélei rendben vannak.", "The edges of the image are fine." ),
        L( "Vágj le legalább ennyit a szélekből, mielőtt a gradienst eltávolítod.", "Crop at least this much from the edges before gradient removal." ) );

   // --- Célpont színe ---
   if ( color && !raw && M.targyszin !== undefined )
   {
      let v = M.targyszin;
      add( "telitettseg", L( "A célpont színessége", "Target saturation" ), hkPercent( v ), v < 0.05 || v > 0.65 ? 1 : 0,
           v < 0.05 ? L( "A célpont szinte színtelen.", "The target is almost colorless." ) : v > 0.65 ? L( "Nagyon erősek a színek, könnyen mesterségesnek hatnak.", "The colors are very strong and may easily look artificial." ) : L( "A színek nem túl halványak és nem túl erősek.", "The colors are neither too pale nor too strong." ),
           v < 0.05 ? L( "Emeld kicsit a telítettséget, maszkkal védve a hátteret.", "Raise the saturation slightly, protecting the background with a mask." ) : L( "Vegyél vissza a telítettségből.", "Reduce the saturation." ) );
      add( "zold", L( "Zöld a célponton", "Green on the target" ), hkPercent( M.zold ), rate( M.zold, 0.05, 0.25 ),
           M.zold < 0.05 ? L( "Nincs zöldes elszíneződés.", "There is no greenish cast." ) : L( "A célpont ekkora része zöldes. Ez ritkán valódi, kivéve az SHO palettát.", "This much of the target is greenish. This is rarely real, except in the SHO palette." ),
           L( "Zöldszűrés (SCNR) óvatos mértékkel.", "Green removal (SCNR) with a moderate amount." ) );
      add( "lila", L( "Lila a célponton", "Purple on the target" ), hkPercent( M.lila ), M.lila < 0.10 ? 0 : 1,
           M.lila < 0.10 ? L( "Nincs feltűnő lila elszíneződés.", "There is no conspicuous purple cast." ) : L( "A célpont ekkora része lilás. Hidrogénköd és kék reflexiós köd keverékénél lehet valódi is.", "This much of the target is purplish. It can be real where hydrogen and blue reflection nebulae mix." ),
           L( "Ha zavar, a lilát külön vedd vissza (fordított SCNR), de a vörös köd színére figyelj.", "If it bothers you, reduce the purple separately (inverted SCNR), but watch the color of the red nebula." ) );
   }

   // --- Csillagok ---
   if ( st.fwhm === undefined )
      add( "csillag", L( "Csillagok", "Stars" ), String( st.lista.length ), -1, L( "Kevés a mérhető csillag, ezért a csillagokat nem értékelem. Csillagtalanított képnél ez rendben van.", "There are too few measurable stars, so the stars are not rated. This is fine for a starless image." ) );
   else
   {
      let size = info.skala > 0 ? st.fwhm*info.skala : 0;
      add( "fedes", L( "A csillagok által fedett terület", "Area covered by stars" ), hkPercent( st.terulet ), -1,
           L( "A kép ekkora részén látszik csillag vagy a fényudvara.", "This much of the image shows a star or its halo." ) +
           ( raw ? L( " Ideiglenes nyújtással mérve, a kész képen más lesz.", " Measured with a temporary stretch; it will differ in the finished image." )
                 : L( " Ha a csillagok elvonják a figyelmet a célpontról, a csillagok visszatételénél a visszafogottabb változat ezt csökkenti.", " If the stars distract from the target, a more restrained variant in the star recombination step reduces this." ) ) );
      // Sűrűség: négyzetfokonként, ha a fejlécből ismert a képskála, különben megapixelenként.
      let area = size ? M.w*M.h*Math.pow( info.skala/3600, 2 ) : M.w*M.h/1.0e6, many = Math.max( ...st.reszek ), few = Math.min( ...st.reszek ), where = k => hkPlace( k%3 - 1, Math.floor( k/3 ) - 1 );
      add( "suruseg", L( "Csillagsűrűség", "Star density" ), hkNumber( st.osszes/area, 0 ) + ( size ? L( " / négyzetfok", " / sq. degree" ) : L( " / megapixel", " / megapixel" ) ), -1,
           L( "Összesen %1 csillagot talált.", "%1 stars were found in total.", st.osszes ) +
           ( few > 0 && many < 1.6*few ? L( " Nagyjából egyenletesen oszlanak el.", " They are spread fairly evenly." )
              : L( " A legtöbb a kép %1 részén van (%2), a legkevesebb a %3 részén (%4). Csillaghalmaz, sötét por vagy fényes köd is okozhatja.", " Most are in the %1 part of the image (%2), fewest in the %3 part (%4). A star cluster, dark dust or a bright nebula can cause this.", where( st.reszek.indexOf( many ) ), many, where( st.reszek.indexOf( few ) ), few ) ) +
           L( " Csak a zajból jól kiemelkedő csillagokat számolja, ezért hosszabb expozíciónál több lesz.", " Only stars well above the noise are counted, so a longer exposure gives more." ) );
      add( "fwhm", L( "Csillagok mérete (FWHM)", "Star size (FWHM)" ), hkNumber( st.fwhm ) + " px" + ( size ? " = " + hkNumber( size ) + "\"" : "" ), raw && size ? rate( size, 3.5, 5.5 ) : -1,
           ( raw ? L( "%1 csillagból mérve.", "Measured on %1 stars.", st.lista.length ) : L( "%1 csillagból mérve. Nyújtott képen a méret csak tájékoztató.", "Measured on %1 stars. In a stretched image the size is only indicative.", st.lista.length ) ) +
           ( raw && size >= 3.5 ? L( " A csillagok nagyok. Nyugtalan levegő, pontatlan fókusz vagy vezetés okozhatja.", " The stars are large. Poor seeing, focus or guiding can cause this." ) : "" ) + ( raw && st.fwhm < 1.8 ? L( " Kevés képpont jut egy csillagra, drizzle segíthet.", " There are few pixels per star; drizzle may help." ) : "" ),
           L( "Ellenőrizd a fókuszt felvétel közben is, és a leggyengébb képeket hagyd ki az összeadásból.", "Check the focus during the session, and leave the weakest frames out of the stack." ) );
      let d = st.irany, e = st.ecc, why = "";
      if ( e >= 0.45 && d )
         why = d.egy > 0.5 ? L( " Mindenhol ugyanabba az irányba nyúltak, ez követési vagy vezetési hiba, esetleg szél.", " They are stretched in the same direction everywhere, which points to tracking, guiding or wind." )
            : Math.abs( d.sugar ) > 0.35 ? L( " A megnyúlás a kép közepéhez igazodik, ez az optikára vagy a korrektor távolságára utal.", " The elongation is arranged around the center of the image, which points to the optics or the corrector spacing." )
            : L( " Nincs egyértelmű iránya.", " It has no clear direction." );
      add( "ecc", L( "Csillagok alakja (excentricitás)", "Star shape (eccentricity)" ), hkNumber( e, 2 ), rate( e, 0.45, 0.62 ),
           ( e < 0.45 ? L( "A csillagok kereknek látszanak.", "The stars look round." ) : L( "A csillagok megnyúltak.", "The stars are elongated." ) ) + why,
           d && Math.abs( d.sugar ) > 0.35 && d.egy < 0.5 ? L( "Ellenőrizd a korrektor és a szenzor távolságát, és a kollimációt.", "Check the spacing between corrector and sensor, and the collimation." )
              : L( "Ellenőrizd a vezetést és a pólusra állást. Meglévő képen a BlurXTerminator „Correct only” módja sokat javíthat.", "Check guiding and polar alignment. For an existing image the “Correct only” mode of BlurXTerminator can help a lot." ) );
      let z = st.zonak, corners = [ 0, 2, 6, 8 ];
      if ( z[4] && corners.every( k => z[k] ) )
      {
         let r = corners.map( k => z[k].fwhm/z[4].fwhm ), worst = Math.max( ...r ), best = Math.min( ...r ), dx = r[1] + r[3] - r[0] - r[2], dy = r[2] + r[3] - r[0] - r[1], far = Math.max( Math.abs( dx ), Math.abs( dy ), 1.0e-9 ), tilt = worst/best > 1.18, all = best > 1.1;
         add( "sarok", L( "Csillagok a sarkokban", "Stars in the corners" ), L( "legfeljebb %1-szoros", "up to %1×", hkNumber( worst, 2 ) ), raw ? rate( Math.max( worst, worst/best ), 1.18, 1.40 ) : Math.min( 1, rate( worst, 1.25, 1.6 ) ),
              worst < 1.18 && !tilt ? L( "A sarkokban is hasonló méretűek, mint középen.", "They are about the same size in the corners as in the middle." )
                 : tilt && !all ? L( "A %1 részen a legnagyobbak, a szemközti oldalon kisebbek. Ez a szenzor dőlésére vagy kollimációs hibára utal.", "They are largest in the %1 part and smaller on the opposite side. This points to sensor tilt or collimation.", hkPlace( dx/far, dy/far ) )
                 : L( "Minden sarokban nagyobbak, mint középen. Ez a korrektor távolságára vagy képmező-görbületre utal.", "They are larger in every corner than in the middle. This points to the corrector spacing or field curvature." ),
              L( "Nézd meg a „Sarkok és közép” nézetet. A felszerelésen a dőlést és a korrektor távolságát érdemes ellenőrizni.", "Look at the “Corners and center” view. On the equipment, check the tilt and the corrector spacing." ) );
      }
      if ( !raw )
      {
         add( "gyuru", L( "Sötét gyűrű a csillagok körül", "Dark rings around stars" ), hkNumber( Math.max( 0, st.gyuru ) ) + " / 255", rate( st.gyuru, 3, 7 ),
              st.gyuru < 3 ? L( "Nem látszik túlzott élesítés.", "There is no sign of oversharpening." ) : L( "A csillagok körül sötétebb gyűrű van, ezt a túl erős élesítés okozza.", "There is a darker ring around the stars, caused by too much sharpening." ),
              L( "Élesítésnél válassz enyhébb változatot, vagy növeld a csillagudvar-korrekciót.", "Choose milder sharpening, or adjust the star halo setting." ) );
         if ( st.szin !== undefined )
         {
            add( "csillagszin", L( "Csillagok színe", "Star color" ), hkPercent( st.szin ), st.szin < 0.05 ? 1 : 0,
                 st.szin < 0.05 ? L( "A csillagok szinte mind fehérek.", "Almost all stars are white." ) : L( "A csillagoknak van színe.", "The stars have color." ),
                 L( "A csillagokat nyújtsd visszafogottabban, és emeld a telítettségüket.", "Stretch the stars more gently and raise their saturation." ) );
            let p = Math.max( st.lila, st.zold );
            add( "csillagelszin", L( "Lilás vagy zöldes csillagok", "Purplish or greenish stars" ), hkPercent( p ), rate( p, 0.08, 0.30 ),
                 p < 0.08 ? L( "Nem jellemző.", "Not a concern." ) : st.lila >= st.zold ? L( "Sok a lilás csillag. A zöldszűrés szokott ilyet hagyni, vagy a lencse színhibája.", "Many stars are purplish. Green removal tends to leave this, or the chromatic aberration of a lens." ) : L( "Sok a zöldes csillag, ilyen színű csillag nincs.", "Many stars are greenish, a color real stars do not have." ),
                 L( "A csillagokat külön kezeld: zöldnél SCNR, lilánál fordított SCNR.", "Treat the stars separately: SCNR for green, inverted SCNR for purple." ) );
         }
      }
   }
   if ( raw && color )
      add( "megoldas", L( "Asztrometriai megoldás", "Astrometric solution" ), info.megoldas ? L( "van", "yes" ) : L( "nincs", "no" ), info.megoldas ? 0 : 1,
           info.megoldas ? L( "A színkalibrálás (SPCC) futtatható.", "Color calibration (SPCC) can run." ) : L( "Enélkül az SPCC színkalibrálás nem fut le.", "Without it SPCC color calibration cannot run." ),
           L( "Futtasd az ImageSolver scriptet, mielőtt bármi mást csinálsz.", "Run the ImageSolver script before anything else." ) );
   return out;
}

// A legfontosabb teendők sorrendje: ami korábbi lépést érint, az előrébb van.
var HK_ORDER = [ "bayer", "megoldas", "szel", "nulla", "gradiens", "udvar", "folt", "szinfolt", "hatterszin", "feher", "csik", "durva", "zaj", "szint", "zold", "lila", "csillagelszin", "gyuru", "ecc", "sarok", "fwhm", "jel", "telitettseg", "csillagszin" ];

function hkTop( items, n )
{
   return items.filter( t => t.jegy > 0 ).sort( ( a, b ) => b.jegy - a.jegy || HK_ORDER.indexOf( a.id ) - HK_ORDER.indexOf( b.id ) ).slice( 0, n );
}

function hkVerdict( M, items )
{
   let bad = items.filter( t => t.jegy == 2 ).length, watch = items.filter( t => t.jegy == 1 ).length, good = items.filter( t => t.jegy == 0 ).length;
   let what = M.linear ? L( "Nyers, még nem nyújtott kép", "Unprocessed, not yet stretched image" ) : L( "Kész, nyújtott kép", "Finished, stretched image" );
   return what + ". " + L( "Rendben: %1, figyelni kell rá: %2, gond: %3.", "Good: %1, needs attention: %2, problem: %3.", good, watch, bad );
}

// ---------------------------------------------------------------------------
// KÉP BEOLVASÁSA ÉS NÉZETEK
// ---------------------------------------------------------------------------

// Egy színcsatorna összes képpontja.
function hkPlane( image, k )
{
   let W = image.width, H = image.height, a = new Float32Array( W*H );
   try
   {
      image.getSamples( a, new Rect( 0, 0, W, H ), k );
      let x = W >> 1, y = H >> 1;
      if ( Math.abs( a[y*W + x] - image.sample( x, y, k ) ) < 1.0e-5 )
         return a;
   }
   catch ( e )
   {
      // Soronként, majd képpontonként is megpróbálja.
   }
   for ( let y = 0, i = 0; y < H; ++y )
      for ( let x = 0; x < W; ++x, ++i )
         a[i] = image.sample( x, y, k );
   return a;
}

function hkKeyword( win, names )
{
   for ( let k of Array.from( win.keywords || [] ) )
      if ( names.indexOf( String( k.name ).trim().toUpperCase() ) >= 0 )
      {
         let v = String( k.value ).replace( /^'|'$/g, "" ).trim();
         if ( v )
            return v;
      }
   return "";
}

// Képskála a fejlécből: ívmásodperc képpontonként. 0, ha nem derül ki.
function hkScale( win )
{
   let f = parseFloat( hkKeyword( win, [ "FOCALLEN" ] ) ), p = parseFloat( hkKeyword( win, [ "XPIXSZ", "PIXSIZE1" ] ) );
   return f > 10 && p > 0.5 && p < 50 ? 206.265*p/f : 0;
}

// Három nézet adatai: a kép, a kiemelt háttér, valamint a sarkok és a közép eredeti méretben.
function hkPictures( M, read )
{
   let W = M.w, H = M.h, make = ( w, h ) => ( { w: w, h: h, p: [] } );
   let s = Math.max( 1, Math.max( W, H )/1400 ), t = Math.max( 1, Math.max( W, H )/560 );
   let whole = make( Math.floor( W/s ), Math.floor( H/s ) ), back = make( Math.floor( W/t ), Math.floor( H/t ) );
   let size = Math.min( 180, Math.floor( Math.min( W, H )/3 ) ), gap = 4, tiles = make( 3*size + 2*gap, 3*size + 2*gap );
   for ( let k = 0; k < M.c; ++k )
   {
      let p = read( k ), view = M.nezet[k], out = new Float32Array( whole.w*whole.h ), n = Math.max( 1, Math.round( s ) );
      for ( let y = 0, i = 0; y < whole.h; ++y )
         for ( let x = 0; x < whole.w; ++x, ++i )
         {
            let X = Math.floor( x*s ), Y = Math.floor( y*s ), v = 0, m = 0;
            for ( let b = 0; b < n && Y + b < H; ++b )
               for ( let a = 0; a < n && X + a < W; ++a, ++m )
                  v += p[( Y + b )*W + X + a];
            out[i] = Math.min( 1, Math.max( 0, view( v/m )/255 ) );
         }
      whole.p.push( out );

      // Kiemelt háttér: a középső érték eltünteti a csillagokat, a háttér eltéréseit ötszörösre nagyítja.
      let level = hkMedian( M.cells.filter( c => c.hatter ).map( c => c.rgb[k] ) ), q = new Float32Array( back.w*back.h ), d = t/5;
      let list = new Float64Array( 25 );
      for ( let y = 0, i = 0; y < back.h; ++y )
         for ( let x = 0; x < back.w; ++x, ++i )
         {
            let m = 0;
            for ( let b = 0; b < 5; ++b )
               for ( let a = 0; a < 5; ++a )
                  list[m++] = p[Math.min( H - 1, Math.floor( y*t + b*d ) )*W + Math.min( W - 1, Math.floor( x*t + a*d ) )];
            q[i] = view( list.slice().sort()[12] );
         }
      let soft = new Float32Array( q.length );
      for ( let y = 0, i = 0; y < back.h; ++y )
         for ( let x = 0; x < back.w; ++x, ++i )
         {
            let v = 0, m = 0;
            for ( let b = Math.max( 0, y - 1 ); b <= Math.min( back.h - 1, y + 1 ); ++b )
               for ( let a = Math.max( 0, x - 1 ); a <= Math.min( back.w - 1, x + 1 ); ++a, ++m )
                  v += q[b*back.w + a];
            soft[i] = Math.min( 1, Math.max( 0, ( 90 + 5*( v/m - level ) )/255 ) );
         }
      back.p.push( soft );

      let tile = new Float32Array( tiles.w*tiles.h ).fill( 0.5 );
      for ( let b = 0; b < 3; ++b )
         for ( let a = 0; a < 3; ++a )
         {
            let X = Math.floor( a*( W - size )/2 ), Y = Math.floor( b*( H - size )/2 );
            for ( let y = 0; y < size; ++y )
               for ( let x = 0; x < size; ++x )
                  tile[( b*( size + gap ) + y )*tiles.w + a*( size + gap ) + x] = Math.min( 1, Math.max( 0, view( p[( Y + y )*W + X + x] )/255 ) );
         }
      tiles.p.push( tile );
   }
   return [ whole, back, tiles ];
}

// Az adatokból bitkép, egy rejtett, azonnal bezárt képen át.
function hkBitmap( picture )
{
   let color = picture.p.length >= 3, n = color ? 3 : 1, win = new ImageWindow( picture.w, picture.h, n, 32, true, color, "HK_ellenorzes" );
   try
   {
      win.mainView.beginProcess( UndoFlag.NoSwapFile );
      try
      {
         let image = win.mainView.image;
         for ( let k = 0; k < n; ++k )
         {
            let p = picture.p[k], done = false;
            try
            {
               image.setSamples( p, new Rect( 0, 0, picture.w, picture.h ), k );
               let i = ( picture.h >> 1 )*picture.w + ( picture.w >> 1 );
               done = Math.abs( image.sample( picture.w >> 1, picture.h >> 1, k ) - p[i] ) < 1.0e-4;
            }
            catch ( e )
            {
               // Képpontonként is beírható.
            }
            if ( !done )
               for ( let y = 0, i = 0; y < picture.h; ++y )
                  for ( let x = 0; x < picture.w; ++x, ++i )
                     image.setSample( p[i], x, y, k );
         }
      }
      finally
      {
         win.mainView.endProcess();
      }
      return win.mainView.image.render();
   }
   finally
   {
      win.forceClose();
   }
}

// ---------------------------------------------------------------------------
// JELENTÉS
// ---------------------------------------------------------------------------

function hkMark( rate )
{
   return rate == 2 ? L( "GOND", "PROBLEM" ) : rate == 1 ? L( "FIGYELJ", "CHECK" ) : rate == 0 ? L( "rendben", "good" ) : "-";
}

function hkReport( R )
{
   let M = R.M, a = Math.max( ...R.items.map( t => t.nev.length ) ), b = Math.max( ...R.items.map( t => t.ertek.length ) ), top = hkTop( R.items, 5 );
   return [ HK_TITLE + " " + HK_VERSION, L( "Kép: %1", "Image: %1", R.name ), L( "Méret: %1 x %2, %3 csatorna", "Size: %1 x %2, %3 channels", M.w, M.h, M.c ), hkVerdict( M, R.items ), "" ].concat(
      top.length ? [ L( "A legfontosabb teendők:", "What to do first:" ) ].concat( top.map( ( t, i ) => ( i + 1 ) + ". " + t.nev + ": " + t.tanacs ), [ "" ] ) : [],
      R.items.map( t => ( hkMark( t.jegy ).padEnd( 9 ) + t.nev.padEnd( a + 2 ) + t.ertek.padEnd( b + 2 ) + t.szoveg ).trimEnd() ) );
}

// ---------------------------------------------------------------------------
// ABLAK
// ---------------------------------------------------------------------------

class HKPicture extends Control
{
   constructor( parent )
   {
      super( parent );
      this.hkBitmap = null;
      this.hkCache = null;
      this.setScaledMinSize( 560, 400 );
      this.onPaint = () => this.hkPaint();
   }

   hkShow2( bitmap )
   {
      this.hkBitmap = bitmap;
      this.hkCache = null;
      this.update();
   }

   hkPaint()
   {
      let g = new Graphics( this );
      try
      {
         g.fillRect( 0, 0, this.width, this.height, new Brush( 0xff202020 ) );
         if ( this.hkBitmap )
         {
            let b = this.hkBitmap, s = Math.min( this.width/b.width, this.height/b.height ), w = Math.max( 1, Math.round( b.width*s ) ), h = Math.max( 1, Math.round( b.height*s ) );
            if ( !this.hkCache || this.hkCache.width != w || this.hkCache.height != h )
               this.hkCache = b.scaledTo( w, h );
            g.drawBitmap( Math.round( ( this.width - w )/2 ), Math.round( ( this.height - h )/2 ), this.hkCache );
         }
      }
      finally
      {
         g.end();
      }
   }
}

class HKCheckDialog extends Dialog
{
   constructor()
   {
      super();
      this.windowTitle = HK_TITLE + " " + HK_VERSION;
      this.userResizable = true;
      this.hkResult = null;     // az utolsó kiértékelés
      this.hkPrevious = null;   // az azt megelőző, másik kép
      this.hkPath = "";
      this.hkBusy = false;
      this.hkKind = 0;
      this.hkTarget = 0;

      let button = f => {
         let b = new PushButton( this );
         b.onClick = f;
         return b;
      };
      let label = rich => {
         let l = new Label( this );
         l.useRichText = rich;
         l.wordWrapping = rich;
         return l;
      };
      let row = ( ...controls ) => {
         let s = new HorizontalSizer;
         s.spacing = 8;
         for ( let c of controls )
            if ( c === null )
               s.addStretch();
            else
               s.add( c );
         return s;
      };

      this.hkSourceLabel = label( false );
      this.hkSource = new ComboBox( this );
      this.hkSource.onItemSelected = () => { this.hkPath = this.hkSource.currentItem < this.hkWindows.length ? "" : this.hkPath; };
      this.hkFileButton = button( () => {
         let d = new OpenFileDialog;
         d.caption = L( "Kép kiválasztása", "Select an image" );
         d.multipleSelections = false;
         d.filters = [ [ L( "Képek", "Images" ), "*.xisf", "*.fits", "*.fit", "*.fts", "*.tif", "*.tiff", "*.png", "*.jpg", "*.jpeg" ] ];
         if ( d.execute() )
         {
            this.hkPath = String( d.fileName || d.filePath || ( d.fileNames || d.filePaths || [] )[0] || "" );
            this.hkSources();
         }
      } );
      this.hkKindLabel = label( false );
      this.hkKindBox = new ComboBox( this );
      this.hkKindBox.onItemSelected = k => { this.hkKind = k; };
      this.hkTargetLabel = label( false );
      this.hkTargetBox = new ComboBox( this );
      this.hkTargetBox.onItemSelected = k => { this.hkTarget = k; };
      this.hkStartButton = button( () => this.hkStart() );
      this.hkStartButton.defaultButton = true;
      this.hkLangButtons = [ "hu", "en" ].map( lang => button( () => {
         hkSetLanguage( lang );
         this.hkRefresh();
      } ) );
      this.hkLangButtons.forEach( ( b, i ) => { b.text = [ "HU", "EN" ][i]; } );

      this.hkPicture = new HKPicture( this );
      this.hkViewButtons = [ 0, 1, 2 ].map( k => button( () => this.hkView( k ) ) );
      this.hkViewText = label( true );

      this.hkSummary = label( true );
      this.hkList = new TreeBox( this );
      this.hkList.alternateRowColor = true;
      this.hkList.headerVisible = true;
      this.hkList.rootDecoration = false;
      this.hkList.multipleSelection = false;
      this.hkList.numberOfColumns = 4;
      this.hkList.setScaledMinSize( 560, 300 );
      this.hkList.onCurrentNodeUpdated = () => this.hkExplain();
      this.hkList.onNodeSelectionUpdated = () => this.hkExplain();
      this.hkDetails = label( true );
      this.hkDetails.setScaledMinSize( 560, 110 );

      this.hkSaveButton = button( () => this.hkSave() );
      this.hkCloseButton = button( () => this.ok() );

      // Háromszög: a munkaterületre húzva ikont készít a scriptből, onnan később is indítható.
      this.hkIcon = null;
      try
      {
         let b = new ToolButton( this );
         b.icon = this.scaledResource( ":/process-interface/new_instance.png" );
         b.setScaledFixedSize( 24, 24 );
         b.onMousePress = () => {
            this.newInstance();
         };
         this.hkIcon = b;
      }
      catch ( e )
      {
         console.warningln( "** " + L( "Az ikonkészítő háromszög nem érhető el: %1", "The triangle for making an icon is not available: %1", e ) );
      }

      let left = new VerticalSizer;
      left.spacing = 8;
      left.add( row( ...this.hkViewButtons, null ) );
      left.add( this.hkPicture, 100 );
      left.add( this.hkViewText );
      let right = new VerticalSizer;
      right.spacing = 8;
      right.add( this.hkSummary );
      right.add( this.hkList, 100 );
      right.add( this.hkDetails );
      let middle = new HorizontalSizer;
      middle.spacing = 12;
      middle.add( left, 50 );
      middle.add( right, 50 );
      let top = new HorizontalSizer;
      top.spacing = 8;
      top.add( this.hkSourceLabel );
      top.add( this.hkSource, 100 );
      top.add( this.hkFileButton );
      for ( let b of this.hkLangButtons )
         top.add( b );
      this.sizer = new VerticalSizer;
      this.sizer.margin = 12;
      this.sizer.spacing = 10;
      this.sizer.add( top );
      this.sizer.add( row( this.hkKindLabel, this.hkKindBox, this.hkTargetLabel, this.hkTargetBox, null, this.hkStartButton ) );
      this.sizer.add( middle, 100 );
      this.sizer.add( this.hkIcon ? row( this.hkIcon, this.hkSaveButton, null, this.hkCloseButton ) : row( this.hkSaveButton, null, this.hkCloseButton ) );
      this.hkShown = 0;
      this.hkRefresh();
      this.adjustToContents();
   }

   // A megnyitott képek, és ha van, a lemezről választott fájl.
   hkSources()
   {
      let active = ImageWindow.activeWindow, id = active && !active.isNull ? String( active.mainView.id ) : "";
      this.hkWindows = Array.from( ImageWindow.windows );
      this.hkSource.clear();
      for ( let w of this.hkWindows )
         this.hkSource.addItem( String( w.mainView.id ) + ( w.filePath ? "  (" + hkName( String( w.filePath ) ) + ")" : "" ) );
      if ( this.hkPath )
         this.hkSource.addItem( hkName( this.hkPath ) );
      let n = this.hkWindows.length + ( this.hkPath ? 1 : 0 );
      this.hkCount = n;
      if ( n )
         this.hkSource.currentItem = this.hkPath ? n - 1 : Math.max( 0, this.hkWindows.findIndex( w => String( w.mainView.id ) == id ) );
      this.hkStartButton.enabled = n > 0;
   }

   hkRefresh()
   {
      let fill = ( box, items, k ) => {
         box.clear();
         for ( let t of items )
            box.addItem( t );
         box.currentItem = k;
      };
      let chosen = this.hkCount ? this.hkSource.currentItem : -1;
      this.hkSources();
      if ( chosen >= 0 && chosen < this.hkCount )
         this.hkSource.currentItem = chosen;
      this.hkSourceLabel.text = L( "Kép:", "Image:" );
      this.hkFileButton.text = L( "Fájlból...", "From file..." );
      this.hkKindLabel.text = L( "Milyen kép?", "What kind?" );
      fill( this.hkKindBox, [ L( "Automatikus", "Automatic" ), L( "Nyers, nyújtatlan master", "Unprocessed linear master" ), L( "Kész, nyújtott kép", "Finished, stretched image" ) ], this.hkKind );
      this.hkTargetLabel.text = L( "Mi van rajta?", "What is in it?" );
      fill( this.hkTargetBox, [ L( "Automatikus", "Automatic" ), L( "Galaxis, halmaz vagy más kis célpont", "Galaxy, cluster or another small target" ), L( "Köd, körülötte háttérrel", "Nebula with background around it" ), L( "A köd kitölti a képet", "Nebulosity fills the frame" ) ], this.hkTarget );
      this.hkStartButton.text = L( "Kiértékelés", "Evaluate" );
      this.hkLangButtons.forEach( ( b, i ) => { b.enabled = hkLang != [ "hu", "en" ][i]; } );
      this.hkViewButtons.forEach( ( b, i ) => { b.text = [ L( "Kép", "Image" ), L( "Kiemelt háttér", "Exaggerated background" ), L( "Sarkok és közép", "Corners and center" ) ][i]; } );
      if ( this.hkIcon )
         this.hkIcon.toolTip = L( "Húzd a munkaterületre, és ikon lesz a scriptből.", "Drag it to the workspace to make an icon of the script." );
      this.hkSaveButton.text = L( "Jelentés mentése txt-be...", "Save report as txt..." );
      this.hkCloseButton.text = L( "Bezárás", "Close" );
      [ L( "Értékelés", "Rating" ), L( "Mit nézett", "What" ), L( "Mért érték", "Measured" ), L( "Előző kép", "Previous image" ) ].forEach( ( t, i ) => this.hkList.setHeaderText( i, t ) );
      // Nyelvváltáskor a szövegek a mérésből újra elkészülnek.
      for ( let R of [ this.hkResult, this.hkPrevious ] )
         if ( R )
            R.items = hkJudge( R.M, R.info );
      this.hkFill();
      this.hkView( this.hkShown );
   }

   hkFill()
   {
      let R = this.hkResult, old = this.hkPrevious && this.hkPrevious.M.linear == ( R && R.M.linear ) ? this.hkPrevious : null;
      this.hkList.clear();
      this.hkSaveButton.enabled = R != null;
      this.hkViewButtons.forEach( b => { b.enabled = R != null; } );
      if ( !R )
      {
         this.hkSummary.text = L( "<p>Válassz egy megnyitott képet vagy egy fájlt, és nyomd meg a <b>Kiértékelés</b> gombot. A script csak mér, a képhez nem nyúl.</p><p>Ha egymás után két képet értékelsz ki, a táblázatban egymás mellett látod őket.</p>",
                                "<p>Choose an open image or a file, then press <b>Evaluate</b>. The script only measures; it does not change the image.</p><p>If you evaluate two images one after the other, the table shows them side by side.</p>" );
         this.hkDetails.text = "";
         return;
      }
      // Ami a legfontosabb, az kerül felülre.
      this.hkRows = R.items.slice().sort( ( a, b ) => b.jegy - a.jegy );
      for ( let t of this.hkRows )
      {
         let node = new TreeBoxNode( this.hkList ), q = old ? old.items.find( p => p.id == t.id ) : null;
         node.setText( 0, hkMark( t.jegy ) );
         node.setText( 1, t.nev );
         node.setText( 2, t.ertek );
         node.setText( 3, q ? q.ertek : "" );
      }
      try
      {
         for ( let i = 0; i < 4; ++i )
            this.hkList.adjustColumnWidthToContents( i );
      }
      catch ( e )
      {
         // Csak az oszlopok szélessége múlik rajta, kézzel is állítható.
      }
      let top = hkTop( R.items, 3 );
      this.hkSummary.text = "<p><b>" + hkEscape( R.name ) + "</b><br/>" + hkVerdict( R.M, R.items ) + ( old ? "<br/>" + L( "Előző kép: %1", "Previous image: %1", hkEscape( old.name ) ) : "" ) + "</p>" +
         ( top.length ? "<p><b>" + L( "Ezekkel kezdd:", "Start with these:" ) + "</b><br/>" + top.map( ( t, i ) => ( i + 1 ) + ". <b>" + t.nev + ":</b> " + t.tanacs ).join( "<br/>" ) + "</p>"
                      : "<p>" + L( "Nem találtam olyat, amin változtatni kellene.", "I found nothing that needs to be changed." ) + "</p>" );
      this.hkDetails.text = L( "<p>Kattints egy sorra a magyarázatért.</p>", "<p>Click a row for an explanation.</p>" );
   }

   hkExplain()
   {
      for ( let i = 0; this.hkResult && i < this.hkList.numberOfChildren; ++i )
         if ( this.hkList.child( i ).selected && this.hkRows[i] )
         {
            let t = this.hkRows[i];
            this.hkDetails.text = "<p><b>" + t.nev + ": " + t.ertek + "</b><br/>" + t.szoveg + "</p>" + ( t.tanacs ? "<p><b>" + L( "Mit tehetsz:", "What you can do:" ) + "</b> " + t.tanacs + "</p>" : "" );
            return;
         }
   }

   hkView( k )
   {
      this.hkShown = k;
      this.hkViewButtons.forEach( ( b, i ) => { b.enabled = this.hkResult != null && i != k; } );
      this.hkViewText.text = !this.hkResult ? "" : [
         this.hkResult.M.linear ? L( "A kép ideiglenesen nyújtva, csak a megjelenítéshez.", "The image with a temporary stretch, for display only." ) : L( "A kép úgy, ahogy van.", "The image as it is." ),
         L( "A háttér eltérései ötszörösre nagyítva, csillagok nélkül. Ami itt egyenletes szürke, az rendben van.", "Differences in the background magnified five times, without stars. Even grey means all is well." ),
         L( "Eredeti méretű részletek: a négy sarok, az élek közepe és a kép közepe.", "Details at original size: the four corners, the middle of the edges and the center." ) ][k];
      this.hkPicture.hkShow2( this.hkResult ? this.hkResult.bitmaps[k] : null );
   }

   hkStart()
   {
      let k = this.hkSource.currentItem, file = k >= this.hkWindows.length;
      if ( this.hkBusy || file && !this.hkPath )
         return;
      this.hkBusy = true;
      this.hkStartButton.enabled = false;
      this.hkStartButton.text = L( "Mérek...", "Measuring..." );
      processEvents();
      let opened = [];
      try
      {
         if ( file )
            opened = Array.from( ImageWindow.open( this.hkPath ) || [] );
         let win = file ? opened[0] : this.hkWindows[k];
         if ( !win || win.isNull )
            throw new Error( L( "a kép nem nyitható meg", "the image cannot be opened" ) );
         let R = hkEvaluate( win, [ "auto", "nyers", "kesz" ][this.hkKind], [ "auto", "kicsi", "kod", "kitolt" ][this.hkTarget] );
         R.name = file ? hkName( this.hkPath ) : String( win.mainView.id );
         R.key = file ? this.hkPath : String( win.mainView.id );
         R.folder = file ? hkFolder( this.hkPath ) : win.filePath ? hkFolder( String( win.filePath ) ) : "";
         if ( this.hkResult && this.hkResult.key != R.key )
            this.hkPrevious = this.hkResult;
         this.hkResult = R;
         for ( let s of hkReport( R ) )
            console.writeln( s );
         this.hkFill();
         this.hkView( this.hkShown );
      }
      catch ( e )
      {
         console.criticalln( "*** " + e );
         ( new MessageBox( L( "Nem sikerült a kiértékelés: %1", "The evaluation failed: %1", e ), HK_TITLE, StdIcon.Error, StdButton.Ok ) ).execute();
      }
      finally
      {
         for ( let w of opened )
            w.forceClose();
         this.hkBusy = false;
         this.hkStartButton.enabled = true;
         this.hkStartButton.text = L( "Kiértékelés", "Evaluate" );
      }
   }

   hkSave()
   {
      let folder = this.hkResult.folder;
      if ( !folder )
      {
         let d = new GetDirectoryDialog;
         d.caption = L( "A kép még nincs elmentve. Hová kerüljön a jelentés?", "The image has not been saved yet. Where should the report go?" );
         if ( !d.execute() )
            return;
         folder = String( d.directory ).replace( /[\/\\]$/, "" );
      }
      try
      {
         let path = hkFreePath( folder + "/" + this.hkResult.name.replace( /\.[^.]+$/, "" ) + "_check" );
         hkWriteText( path, hkReport( this.hkResult ) );
         ( new MessageBox( L( "A jelentés elkészült:", "The report was saved:" ) + "\n" + path, HK_TITLE, StdIcon.Information, StdButton.Ok ) ).execute();
      }
      catch ( e )
      {
         ( new MessageBox( L( "A jelentést nem sikerült menteni: %1", "Could not save the report: %1", e ), HK_TITLE, StdIcon.Error, StdButton.Ok ) ).execute();
      }
   }
}

function hkEscape( text )
{
   return String( text ).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ).replace( />/g, "&gt;" );
}

// ---------------------------------------------------------------------------
// FUTTATÁS
// ---------------------------------------------------------------------------

function hkEvaluate( win, kind, target )
{
   let image = win.mainView.image, start = Date.now(), C = image.numberOfChannels >= 3 ? 3 : 1;
   if ( Math.min( image.width, image.height ) < 200 )
      throw new Error( L( "a kép túl kicsi, legalább 200 képpont kell", "the image is too small; at least 200 pixels are needed" ) );
   let read = k => hkPlane( image, k ), M = hkAnalyse( image.width, image.height, C, read, kind, target, () => processEvents() );
   let info = { skala: hkScale( win ), bayer: hkKeyword( win, [ "BAYERPAT", "COLORTYP" ] ), megoldas: !!win.hasAstrometricSolution };
   let bitmaps = hkPictures( M, read ).map( hkBitmap );
   console.writeln( L( "Mérés ideje: %1 s", "Measuring time: %1 s", hkNumber( ( Date.now() - start )/1000 ) ) );
   return { M: M, info: info, items: hkJudge( M, info ), bitmaps: bitmaps };
}

function hkMain()
{
   hkLoadLanguage();
   console.show();
   ( new HKCheckDialog ).execute();
}

hkMain();
