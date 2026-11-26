// --- Map Module (Leaflet.js + Snap Bounds + Firestore + GeoJSON Dijkstra Routing with Auto-Snap & Live Navigation) ---
import { db, collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot } from './firebase-init.js';

const CAMPUS_CENTER = [4.443989, 101.131422];
const DEFAULT_ZOOM = 17; 

const CAMPUS_SHAPE = [
  [4.447516, 101.130022], 
  [4.444112, 101.127343], 
  [4.440056, 101.132015], 
  [4.444738, 101.133190]  
];

const CAMPUS_POLYGON = L.polygon(CAMPUS_SHAPE);
const CAMPUS_BOUNDS = CAMPUS_POLYGON.getBounds();

let map;
let mapMarkers = [];
let currentFacilityMarker = null; 
let routingControl = null;
let routePolyline = null;
let currentRouteLayers = []; 
let activeRouteIndex = 0;    
let calculatedRoutes = [];   
let searchRadiusCircle = null; 
let userLatLng = null;
let userMarker = null;

// Status & Destinasi Navigasi Real-Time
let isNavigating = false;
let navigationDestination = null;

let networkGraph = {}; 
let graphNodes = {};   
// Dikurangkan dari 30m ke 3m supaya simpang/laluan rapat dalam bangunan tidak bercantum secara salah
const SNAP_TOLERANCE_METERS = 3; 

let buildingsCache = [];

// Penanda Pin Bangunan (Saiz Kecil)
const smallBuildingIcon = L.icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [18, 28],
  iconAnchor: [9, 28],
  popupAnchor: [0, -24],
  shadowSize: [25, 25]
});

function getStoredBuildings() {
  return buildingsCache;
}

function listenToBuildings() {
  const buildingsRef = collection(db, 'buildings');
  onSnapshot(buildingsRef, (snapshot) => {
    buildingsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    if (map) renderMapMarkers();
    if (window.renderBuildingList) window.renderBuildingList();
  }, (err) => {
    console.error('Ralat mendengar koleksi buildings:', err);
  });
}

async function seedBuildingsIfEmpty() {
  const seedMarkerRef = doc(db, 'meta', 'seededBuildings');
  const seedMarkerSnap = await getDoc(seedMarkerRef);
  if (seedMarkerSnap.exists()) return; 

  await setDoc(seedMarkerRef, { seededAt: Date.now() });
  if (window.defaultBuildings) {
    for (const bld of window.defaultBuildings) {
      await addDoc(collection(db, 'buildings'), bld);
    }
  }
}

async function addBuildingDoc(data) {
  return addDoc(collection(db, 'buildings'), data);
}

async function updateBuildingDoc(id, data) {
  return updateDoc(doc(db, 'buildings', id), data);
}

async function deleteBuildingDoc(id) {
  return deleteDoc(doc(db, 'buildings', id));
}

window.getStoredBuildings = getStoredBuildings;
window.addBuildingDoc = addBuildingDoc;
window.updateBuildingDoc = updateBuildingDoc;
window.deleteBuildingDoc = deleteBuildingDoc;

function initMap() {
  const container = document.getElementById('map');
  if (!container || map) return;

  map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
    maxBounds: CAMPUS_BOUNDS,
    maxBoundsViscosity: 1.0,
    minZoom: 15,
    maxZoom: 22
  }).setView(CAMPUS_CENTER, DEFAULT_ZOOM);

  window.map = map;

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 22,
    maxNativeZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  setupCustomZoomControl();

  L.polygon(CAMPUS_SHAPE, {
    color: '#14919B',
    weight: 2,
    fill: false,
    dashArray: '6 6',
    interactive: false
  }).addTo(map);

  renderMapMarkers();
  setupMapSearch();
  setupRoutingSystem();
  setupLocationPermissionModal();

  loadGeoJsonRoute();
  listenToBuildings();
  seedBuildingsIfEmpty();
}

async function loadGeoJsonRoute() {
  try {
    const response = await fetch('./Geo.json');
    if (!response.ok) throw new Error('Gagal memuatkan fail Geo.json');
    
    const geojsonData = await response.json();
    buildGraphFromGeoJSON(geojsonData);
    console.log("Rangkaian jalan GeoJSON & Graf Dijkstra berjaya dibina!");
  } catch (error) {
    console.error('Ralat memuatkan GeoJSON:', error);
  }
}

function getOrCreateNodeKey(lat, lng) {
  for (let key in graphNodes) {
    const [eLat, eLng] = graphNodes[key];
    const dist = getHaversineDistance(lat, lng, eLat, eLng);
    if (dist <= SNAP_TOLERANCE_METERS) {
      return key; 
    }
  }

  const roundedLat = lat.toFixed(6);
  const roundedLng = lng.toFixed(6);
  const newKey = `${roundedLat},${roundedLng}`;
  graphNodes[newKey] = [lat, lng];
  return newKey;
}

function buildGraphFromGeoJSON(geojson) {
  networkGraph = {};
  graphNodes = {};

  const processLineString = (coords) => {
    for (let i = 0; i < coords.length - 1; i++) {
      const p1 = coords[i];   
      const p2 = coords[i+1]; 

      const k1 = getOrCreateNodeKey(p1[1], p1[0]);
      const k2 = getOrCreateNodeKey(p2[1], p2[0]);

      if (k1 === k2) continue; 

      const node1Coords = graphNodes[k1];
      const node2Coords = graphNodes[k2];
      const dist = getHaversineDistance(node1Coords[0], node1Coords[1], node2Coords[0], node2Coords[1]);

      if (!networkGraph[k1]) networkGraph[k1] = [];
      if (!networkGraph[k2]) networkGraph[k2] = [];

      networkGraph[k1].push({ node: k2, weight: dist });
      networkGraph[k2].push({ node: k1, weight: dist });
    }
  };

  if (geojson.type === 'FeatureCollection' && geojson.features) {
    geojson.features.forEach(feature => {
      if (feature.geometry && feature.geometry.type === 'LineString') {
        processLineString(feature.geometry.coordinates);
      }
    });
  } else if (geojson.type === 'Feature' && geojson.geometry && geojson.geometry.type === 'LineString') {
    processLineString(geojson.geometry.coordinates);
  }
}

function findNearestGraphNode(lat, lng) {
  let minDist = Infinity;
  let nearestKey = null;

  for (let key in graphNodes) {
    const [nLat, nLng] = graphNodes[key];
    const dist = getHaversineDistance(lat, lng, nLat, nLng);
    if (dist < minDist) {
      minDist = dist;
      nearestKey = key;
    }
  }
  return nearestKey;
}

function dijkstra(startKey, endKey, penalizedEdges = new Map()) {
  const distances = {};
  const previous = {};
  const unvisited = new Set(Object.keys(networkGraph));

  for (let node of unvisited) {
    distances[node] = Infinity;
    previous[node] = null;
  }
  distances[startKey] = 0;

  while (unvisited.size > 0) {
    let current = null;
    for (let node of unvisited) {
      if (current === null || distances[node] < distances[current]) {
        current = node;
      }
    }

    if (current === endKey || distances[current] === Infinity) break;

    unvisited.delete(current);

    for (let neighbor of networkGraph[current] || []) {
      if (unvisited.has(neighbor.node)) {
        let edgeKey = `${current}->${neighbor.node}`;
        let penalty = penalizedEdges.get(edgeKey) || 1.0;
        let alt = distances[current] + (neighbor.weight * penalty);
        
        if (alt < distances[neighbor.node]) {
          distances[neighbor.node] = alt;
          previous[neighbor.node] = current;
        }
      }
    }
  }

  const path = [];
  let curr = endKey;
  if (distances[endKey] === Infinity) return []; 

  while (curr) {
    path.unshift(graphNodes[curr]);
    curr = previous[curr];
  }
  return path;
}

function findMultipleRoutes(startKey, endKey) {
  const routes = [];
  
  const route1 = dijkstra(startKey, endKey);
  if (route1.length > 0) {
    routes.push({ name: 'Laluan 1 (Terdekat)', path: route1 });
  } else {
    return [];
  }

  const getOverlapRatio = (pathA, pathB) => {
    const setA = new Set(pathA.map(pt => `${pt[0].toFixed(6)},${pt[1].toFixed(6)}`));
    let overlapCount = 0;
    pathB.forEach(pt => {
      const k = `${pt[0].toFixed(6)},${pt[1].toFixed(6)}`;
      if (setA.has(k)) overlapCount++;
    });
    return overlapCount / Math.min(pathA.length, pathB.length);
  };

  const penalized1 = new Map();
  for (let i = 0; i < route1.length - 1; i++) {
    let k1 = `${route1[i][0].toFixed(6)},${route1[i][1].toFixed(6)}`;
    let k2 = `${route1[i+1][0].toFixed(6)},${route1[i+1][1].toFixed(6)}`;
    penalized1.set(`${k1}->${k2}`, 1.8);
    penalized1.set(`${k2}->${k1}`, 1.8);
  }
  
  const route2 = dijkstra(startKey, endKey, penalized1);
  if (route2.length > 0 && getOverlapRatio(route1, route2) < 0.85) {
    routes.push({ name: 'Laluan 2 (Alt Terdekat)', path: route2 });
  }

  const penalized2 = new Map(penalized1);
  const targetRoute = route2.length > 0 ? route2 : route1;
  for (let i = 0; i < targetRoute.length - 1; i++) {
    let k1 = `${targetRoute[i][0].toFixed(6)},${targetRoute[i][1].toFixed(6)}`;
    let k2 = `${targetRoute[i+1][0].toFixed(6)},${targetRoute[i+1][1].toFixed(6)}`;
    penalized2.set(`${k1}->${k2}`, 2.5);
    penalized2.set(`${k2}->${k1}`, 2.5);
  }

  const route3 = dijkstra(startKey, endKey, penalized2);
  if (
    route3.length > 0 && 
    getOverlapRatio(route1, route3) < 0.85 && 
    (routes.length < 2 || getOverlapRatio(route2, route3) < 0.85)
  ) {
    routes.push({ name: 'Laluan 3 (Alt Terdekat)', path: route3 });
  }

  return routes;
}

function setupCustomZoomControl() {
  const CustomZoom = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd: function (map) {
      const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control custom-zoom-control');

      const zoomIn = L.DomUtil.create('a', 'zoom-btn', container);
      zoomIn.href = '#';
      zoomIn.title = 'Zoom in';
      zoomIn.innerHTML = '+';

      const resetZoom = L.DomUtil.create('a', 'zoom-btn reset-btn', container);
      resetZoom.href = '#';
      resetZoom.title = 'Reset Paparan Kampus';
      resetZoom.innerHTML = '<span class="material-symbols-rounded" style="font-size:18px; display:block; line-height:26px;">restart_alt</span>';

      const zoomOut = L.DomUtil.create('a', 'zoom-btn', container);
      zoomOut.href = '#';
      zoomOut.title = 'Zoom out';
      zoomOut.innerHTML = '−';

      L.DomEvent.on(zoomIn, 'click', (e) => {
        L.DomEvent.stopPropagation(e);
        L.DomEvent.preventDefault(e);
        map.zoomIn();
      });

      L.DomEvent.on(resetZoom, 'click', (e) => {
        L.DomEvent.stopPropagation(e);
        L.DomEvent.preventDefault(e);
        map.fitBounds(CAMPUS_BOUNDS, { padding: [20, 20], animate: true });
      });

      L.DomEvent.on(zoomOut, 'click', (e) => {
        L.DomEvent.stopPropagation(e);
        L.DomEvent.preventDefault(e);
        map.zoomOut();
      });

      return container;
    }
  });

  new CustomZoom().addTo(map);
}

function setupLocationPermissionModal() {
  const modal = document.getElementById('location-modal');
  const allowBtn = document.getElementById('allow-location-btn');
  const denyBtn = document.getElementById('deny-location-btn');

  if (!modal || !allowBtn || !denyBtn) return;

  denyBtn.addEventListener('click', () => {
    modal.classList.add('hidden');
  });

  allowBtn.addEventListener('click', () => {
    modal.classList.add('hidden');
    requestGPSLocation();
  });
}

function promptLocationPermission(onSuccessCallback) {
  if (userLatLng) {
    if (onSuccessCallback) onSuccessCallback(userLatLng);
    return;
  }

  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((result) => {
      if (result.state === 'granted') {
        requestGPSLocation(onSuccessCallback);
      } else if (result.state === 'prompt') {
        const modal = document.getElementById('location-modal');
        if (modal) {
          modal.classList.remove('hidden');
          window.pendingLocationCallback = onSuccessCallback;
        } else {
          requestGPSLocation(onSuccessCallback);
        }
      } else if (result.state === 'denied') {
        alert('Akses lokasi telah disekat pada browser. Sila benarkan akses lokasi di tetapan peranti/pelayar anda.');
      }
    }).catch(() => {
      requestGPSLocation(onSuccessCallback);
    });
  } else {
    requestGPSLocation(onSuccessCallback);
  }
}

function requestGPSLocation(callback) {
  if (!navigator.geolocation) {
    alert('Peranti ini tidak menyokong fungsi GPS.');
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      userLatLng = { lat: latitude, lng: longitude };

      if (userMarker) {
        userMarker.setLatLng([latitude, longitude]);
      } else {
        const userIcon = L.divIcon({
          className: 'user-location-pin',
          html: `<div style="background:#1a73e8; border:2px solid #fff; width:12px; height:12px; border-radius:50%; box-shadow:0 0 6px rgba(0,0,0,0.4);"></div>`,
          iconSize: [12, 12],
          iconAnchor: [6, 6]
        });
        userMarker = L.marker([latitude, longitude], { icon: userIcon }).addTo(map);
      }

      const cb = callback || window.pendingLocationCallback;
      if (cb) {
        cb(userLatLng);
        window.pendingLocationCallback = null;
      }
    },
    (err) => {
      alert('Gagal mendapatkan lokasi. Sila pastikan GPS peranti diaktifkan.');
      console.error(err);
    },
    { enableHighAccuracy: true }
  );

  // KEMASKINI REAL-TIME: Pantau pergerakan berjalan pengguna
  navigator.geolocation.watchPosition((pos) => {
    const { latitude, longitude } = pos.coords;
    userLatLng = { lat: latitude, lng: longitude };

    if (userMarker) {
      userMarker.setLatLng([latitude, longitude]);
    }

    // Jika mod navigasi aktif, kemaskini laluan, masa, dan jarak
    if (isNavigating && navigationDestination) {
      updateLiveNavigation(userLatLng, navigationDestination.coords, navigationDestination.name);
    }
  }, (err) => console.error(err), { 
    enableHighAccuracy: true,
    maximumAge: 1000,
    timeout: 5000 
  });
}

// FUNGSI UNTUK MENGEMASKINI LALUAN REAL-TIME SEMASA BERJALAN
function updateLiveNavigation(from, to, destName = '') {
  currentRouteLayers.forEach(layer => map.removeLayer(layer));
  currentRouteLayers = [];
  calculatedRoutes = [];

  const startPt = [from.lat, from.lng];
  const destPt = [to.lat, to.lng];

  if (Object.keys(networkGraph).length > 0) {
    const startKey = findNearestGraphNode(from.lat, from.lng);
    const endKey = findNearestGraphNode(to.lat, to.lng);

    if (!startKey || !endKey) return;

    const generatedRoutes = findMultipleRoutes(startKey, endKey);
    if (generatedRoutes.length === 0) return;

    generatedRoutes.forEach((rt, idx) => {
      const routePath = [startPt, ...rt.path, destPt];
      const totalDist = calculatePathDistance(routePath);
      const distKm = (totalDist / 1000).toFixed(3);
      const mins = Math.max(1, Math.round((totalDist / 1000) / 4.5 * 60));

      calculatedRoutes.push({
        name: rt.name,
        distKm,
        mins,
        destName
      });

      const polyline = L.polyline(routePath, {
        color: idx === activeRouteIndex ? '#14919B' : '#94a3b8',
        weight: idx === activeRouteIndex ? 6 : 4,
        opacity: idx === activeRouteIndex ? 1.0 : 0.5,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);

      currentRouteLayers.push(polyline);
    });

    if (currentRouteLayers[activeRouteIndex]) {
      currentRouteLayers[activeRouteIndex].bringToFront();
    }

    const selectedData = calculatedRoutes[activeRouteIndex] || calculatedRoutes[0];
    const timeEl = document.getElementById('route-time');
    const distEl = document.getElementById('route-dist');

    if (timeEl && selectedData) {
      timeEl.innerText = `${selectedData.destName ? selectedData.destName + ' • ' : ''}${selectedData.mins} min`;
    }
    if (distEl && selectedData) {
      distEl.innerText = `(${selectedData.distKm} km)`;
    }

    renderRouteDropdown();
  }
}

function getAllEntities() {
  const buildings = getStoredBuildings() || [];
  const rooms = window.getStoredRooms ? window.getStoredRooms() : [];
  const facilities = window.getStoredFacilities ? window.getStoredFacilities() : [];

  const bldList = buildings.map(b => ({
    id: b.id,
    name: b.name,
    category: b.category || 'Building',
    type: 'Building',
    lat: b.lat,
    lng: b.lng,
    desc: b.desc,
    operatingHours: b.operatingHours,
    noStatus: b.noStatus
  }));

  const facList = facilities.map(f => {
    let lat = f.lat, lng = f.lng;
    if ((!lat || !lng) && f.buildingName) {
      const b = buildings.find(bld => bld.name && bld.name.toLowerCase() === f.buildingName.toLowerCase());
      if (b) { lat = b.lat; lng = b.lng; }
    }
    return {
      id: f.id,
      name: f.name,
      category: f.category || 'Facility',
      type: 'Facility',
      buildingName: f.buildingName,
      lat, lng,
      desc: f.desc,
      item: f
    };
  });

  const roomList = rooms.map(r => {
    let lat = r.lat, lng = r.lng;
    if ((!lat || !lng) && r.building) {
      const b = buildings.find(bld => bld.name && bld.name.toLowerCase() === r.building.toLowerCase());
      if (b) { lat = b.lat; lng = b.lng; }
    }
    return {
      id: r.id,
      name: r.name,
      category: 'Room',
      type: 'Room',
      buildingName: r.building,
      lat, lng,
      desc: r.desc,
      item: r
    };
  });

  return [...bldList, ...facList, ...roomList];
}

export function searchNearMe(searchTerm = '', radiusMeter = 300) {
  promptLocationPermission((userPos) => {
    if (!userPos || !map) return;

    if (searchRadiusCircle) {
      map.removeLayer(searchRadiusCircle);
      searchRadiusCircle = null;
    }

    const entities = getAllEntities();
    const cleanSearch = searchTerm.replace(/\bnear\s*me\b/gi, '').trim().toLowerCase();

    let matches = entities.filter(item => {
      if (!item.lat || !item.lng) return false;
      const dist = getHaversineDistance(userPos.lat, userPos.lng, item.lat, item.lng);
      if (dist > radiusMeter) return false;

      if (!cleanSearch) return true; 

      const isName = item.name && item.name.toLowerCase().includes(cleanSearch);
      const isCat = item.category && item.category.toLowerCase().includes(cleanSearch);
      const isBld = item.buildingName && item.buildingName.toLowerCase().includes(cleanSearch);
      const isDesc = item.desc && item.desc.toLowerCase().includes(cleanSearch);

      let isRestroomSynonym = false;
      if (cleanSearch.includes('tandas') || cleanSearch.includes('toilet')) {
        const catLower = (item.category || '').toLowerCase();
        const nameLower = (item.name || '').toLowerCase();
        isRestroomSynonym = catLower.includes('restroom') || catLower.includes('toilet') || catLower.includes('tandas') ||
                            nameLower.includes('restroom') || nameLower.includes('toilet') || nameLower.includes('tandas');
      }

      return isName || isCat || isBld || isDesc || isRestroomSynonym;
    });

    matches.sort((a, b) => {
      const distA = getHaversineDistance(userPos.lat, userPos.lng, a.lat, a.lng);
      const distB = getHaversineDistance(userPos.lat, userPos.lng, b.lat, b.lng);
      return distA - distB;
    });

    if (matches.length > 0) {
      const closest = matches[0];
      if (closest.type === 'Building') flyToBuilding(closest.id);
      else showFacilityOnMap(closest.item || closest);

      renderSearchResultsDropdown(matches, `Terdekat (${matches.length} dijumpai)`);
    } else {
      renderSearchResultsDropdown([], `Tiada "${cleanSearch || 'lokasi'}" berdekatan dalam ${radiusMeter}m`);
    }
  });
}

function renderSearchResultsDropdown(results, titleTag = '') {
  const resultsDropdown = document.getElementById('map-search-results');
  if (!resultsDropdown) return;

  if (results.length === 0) {
    resultsDropdown.innerHTML = `<div class="search-result-item" style="color:#64748b;">${titleTag || 'Tiada lokasi dijumpai'}</div>`;
  } else {
    resultsDropdown.innerHTML = `
      ${titleTag ? `<div style="padding:6px 12px; font-size:11px; font-weight:bold; color:#14919B; background:#f0fdf4; border-bottom:1px solid #e2e8f0;">${titleTag}</div>` : ''}
      ${results.map(m => `
        <div class="search-result-item" data-id="${m.id}" data-type="${m.type}">
          <strong>${m.name}</strong> <small>(${m.type})</small>
          ${m.buildingName ? `<br><span style="font-size:10px; color:gray;">${m.buildingName}</span>` : ''}
        </div>
      `).join('')}
    `;
  }
  resultsDropdown.classList.remove('hidden');
}

function renderMapMarkers() {
  if (!map) return;
  mapMarkers.forEach(m => map.removeLayer(m.marker));
  mapMarkers = [];

  const buildings = getStoredBuildings();
  buildings.forEach(bld => {
    if (!bld.lat || !bld.lng) return;
    
    let status = null;
    if (window.getBuildingStatus && bld.operatingHours) {
      status = window.getBuildingStatus(bld.operatingHours);
    } else if (window.getFacilityStatus && bld.operatingHours) {
      status = window.getFacilityStatus(bld.operatingHours);
    }

    let statusTextHtml = '';
    if (status && !bld.noStatus) {
      const isGreen = status.isOpen || status.text === 'Open' || status.text === 'Open 24 Hours';
      const colorHex = isGreen ? '#16a34a' : '#dc2626';
      statusTextHtml = `<div style="font-size:11px; font-weight:700; color:${colorHex}; margin:2px 0 4px 0;">● ${status.text}</div>`;
    }

    const marker = L.marker([bld.lat, bld.lng], { icon: smallBuildingIcon }).addTo(map);
    const popupContent = `
      <div style="font-family: sans-serif; min-width: 140px;">
        <h4 style="margin:0; font-size:13px; color:#042C71;">${bld.name}</h4>
        <span style="font-size:10px; background:#424463; color:#fff; padding:2px 6px; border-radius:8px; display:inline-block; margin:2px 0;">${bld.category || 'Building'}</span>
        ${statusTextHtml}
        ${bld.desc ? `<p style="margin:2px 0 0 0; font-size:11px; color:#1B1B24;">${bld.desc}</p>` : ''}
      </div>
    `;
    marker.bindPopup(popupContent);
    mapMarkers.push({ id: bld.id, building: bld, marker });
  });
}

function flyToBuilding(buildingId) {
  const item = mapMarkers.find(m => m.id === buildingId);
  if (item && map) {
    map.flyTo([item.building.lat, item.building.lng], 18, { duration: 1.2 });
    item.marker.openPopup();
  }
}

export function showFacilityOnMap(facility) {
  if (!facility || !map) return;

  let lat = facility.lat;
  let lng = facility.lng;
  const bldName = facility.buildingName || facility.building;

  if ((!lat || !lng) && bldName) {
    const buildings = getStoredBuildings();
    const bld = buildings.find(b => b.name && b.name.toLowerCase() === bldName.toLowerCase());
    if (bld) { lat = bld.lat; lng = bld.lng; }
  }

  if (!lat || !lng) {
    alert(`Lokasi peta bagi "${facility.name}" belum ditetapkan.`);
    return;
  }

  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const mapScreen = document.getElementById('screen-map');
  if (mapScreen) mapScreen.classList.add('active');

  document.querySelectorAll('.bottom-nav .nav-item').forEach(item => {
    if (item.dataset.target === 'screen-map') item.classList.add('active');
    else item.classList.remove('active');
  });

  map.invalidateSize();

  if (currentFacilityMarker) {
    map.removeLayer(currentFacilityMarker);
    currentFacilityMarker = null;
  }

  let status = null;

  if (facility.operatingHours) {
    if (window.getRoomStatus) status = window.getRoomStatus(facility.operatingHours);
    if ((!status || status.text === "Closed") && window.getFacilityStatus) {
      status = window.getFacilityStatus(facility.operatingHours);
    }
  }

  if ((!status || status.detail === "No schedule set") && bldName) {
    const buildings = getStoredBuildings();
    const parentBld = buildings.find(b => b.name && b.name.toLowerCase() === bldName.toLowerCase());
    if (parentBld && parentBld.operatingHours) {
      if (window.getBuildingStatus) status = window.getBuildingStatus(parentBld.operatingHours);
      else if (window.getFacilityStatus) status = window.getFacilityStatus(parentBld.operatingHours);
    }
  }

  const isRoom = facility.capacity !== undefined || facility.building !== undefined;
  const iconName = isRoom ? 'meeting_room' : 'diversity_3';
  const badgeColor = isRoom ? '#2563eb' : '#002868';

  let statusTextHtml = '';
  if (status && !facility.noStatus) {
    const isGreen = status.isOpen || status.text === 'Open' || status.text === 'Open 24 Hours';
    const colorHex = isGreen ? '#16a34a' : '#dc2626';
    statusTextHtml = `<div style="font-size:11px; font-weight:700; color:${colorHex}; margin:2px 0 4px 0;">● ${status.text}</div>`;
  }

  const popupContent = `
    <div style="font-family: sans-serif; min-width: 150px;">
      ${bldName ? `<div style="font-size:9px; font-weight:700; color:#64748b; text-transform:uppercase;">${bldName}</div>` : ''}
      <h4 style="margin:2px 0; font-size:13px; color:#042C71;">${facility.name}</h4>
      <span style="font-size:10px; background:#4b5373; color:#fff; padding:2px 6px; border-radius:6px; display:inline-block; margin-bottom:2px;">${facility.category || 'General'}</span>
      ${statusTextHtml}
      ${facility.capacity ? `<div style="font-size:10px; color:#424463; font-weight:600; margin-bottom:2px;">Kapasiti: ${facility.capacity} orang</div>` : ''}
      ${facility.desc ? `<p style="margin:2px 0 0 0; font-size:11px; color:#475569;">${facility.desc}</p>` : ''}
    </div>
  `;

  const facIcon = L.divIcon({
    className: 'facility-custom-pin',
    html: `<div style="background:${badgeColor}; color:white; border:2px solid #fff; width:22px; height:22px; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 5px rgba(0,0,0,0.4);"><span class="material-symbols-rounded" style="font-size:13px;">${iconName}</span></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11]
  });

  currentFacilityMarker = L.marker([lat, lng], { icon: facIcon }).addTo(map);
  currentFacilityMarker.bindPopup(popupContent);

  currentFacilityMarker.on('popupclose', () => {
    if (currentFacilityMarker) {
      map.removeLayer(currentFacilityMarker);
      currentFacilityMarker = null;
    }
  });

  map.flyTo([lat, lng], 18, { duration: 1.2 });
  setTimeout(() => {
    if (currentFacilityMarker) currentFacilityMarker.openPopup();
  }, 1200);
}

window.flyToBuilding = flyToBuilding;
window.renderMapMarkers = renderMapMarkers;
window.showFacilityOnMap = showFacilityOnMap;
window.searchNearMe = searchNearMe;

function setupMapSearch() {
  const searchInput = document.getElementById('map-search-input');
  const resultsDropdown = document.getElementById('map-search-results');

  if (!searchInput || !resultsDropdown) return;

  searchInput.addEventListener('input', (e) => {
    const query = e.target.value.trim();
    if (!query) {
      resultsDropdown.classList.add('hidden');
      if (searchRadiusCircle) map.removeLayer(searchRadiusCircle);
      return;
    }

    if (/\bnear\s*me\b/i.test(query)) {
      searchNearMe(query, 300); 
      return;
    }

    const entities = getAllEntities();
    const queryLower = query.toLowerCase();

    const matches = entities.filter(item => 
      (item.name && item.name.toLowerCase().includes(queryLower)) ||
      (item.category && item.category.toLowerCase().includes(queryLower)) ||
      (item.buildingName && item.buildingName.toLowerCase().includes(queryLower)) ||
      (item.desc && item.desc.toLowerCase().includes(queryLower))
    );

    renderSearchResultsDropdown(matches);
  });

  resultsDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('.search-result-item');
    if (item && item.dataset.id) {
      const type = item.dataset.type;
      const itemId = item.dataset.id;
      const entities = getAllEntities();
      const selected = entities.find(e => e.id === itemId && e.type === type);

      if (selected) {
        if (type === 'Building') flyToBuilding(itemId);
        else showFacilityOnMap(selected.item || selected);
      }
      resultsDropdown.classList.add('hidden');
      searchInput.value = '';
    }
  });
}

function clearRoute() {
  currentRouteLayers.forEach(layer => map.removeLayer(layer));
  currentRouteLayers = [];
  calculatedRoutes = [];
  activeRouteIndex = 0;

  // Hentikan penjejakan laluan aktif
  isNavigating = false;
  navigationDestination = null;
}

function selectRouteOption(index) {
  if (index < 0 || index >= currentRouteLayers.length) return;
  
  activeRouteIndex = index;

  currentRouteLayers.forEach((layer, i) => {
    if (i === index) {
      layer.setStyle({ color: '#14919B', weight: 6, opacity: 1.0 });
      layer.bringToFront();
    } else {
      layer.setStyle({ color: '#94a3b8', weight: 4, opacity: 0.5 });
    }
  });

  const selectedData = calculatedRoutes[index];
  const timeEl = document.getElementById('route-time');
  const distEl = document.getElementById('route-dist');
  
  if (timeEl) timeEl.innerText = `${selectedData.destName ? selectedData.destName + ' • ' : ''}${selectedData.mins} min`;
  if (distEl) distEl.innerText = `(${selectedData.distKm} km)`;

  renderRouteDropdown();
}

function renderRouteDropdown() {
  const dropdown = document.getElementById('route-selector-dropdown');
  if (!dropdown) return;

  if (calculatedRoutes.length <= 1) {
    dropdown.innerHTML = `<option value="0" disabled selected style="color:#000;">1 Laluan Sahaja</option>`;
    dropdown.disabled = true;
    dropdown.style.opacity = "0.6";
  } else {
    dropdown.disabled = false;
    dropdown.style.opacity = "1";
    dropdown.innerHTML = calculatedRoutes.map((r, i) => `
      <option value="${i}" ${i === activeRouteIndex ? 'selected' : ''} style="color:#000;">
        ${r.name} (${r.mins} min)
      </option>
    `).join('');
  }
}

function drawRoute(from, to, destName = '') {
  clearRoute();

  // Aktifkan tetapan navigasi live
  navigationDestination = { coords: to, name: destName };
  isNavigating = true;
  
  const startPt = [from.lat, from.lng];
  const destPt = [to.lat, to.lng];

  if (Object.keys(networkGraph).length > 0) {
    const startKey = findNearestGraphNode(from.lat, from.lng);
    const endKey = findNearestGraphNode(to.lat, to.lng);

    if (!startKey || !endKey) {
      alert("Gagal menemui simpang GeoJSON yang berdekatan.");
      return;
    }

    const generatedRoutes = findMultipleRoutes(startKey, endKey);

    if (generatedRoutes.length === 0) {
      alert("Tiada sambungan jalan GeoJSON dijumpai antara dua lokasi ini.");
      return;
    }

    generatedRoutes.forEach((rt, idx) => {
      const routePath = [startPt, ...rt.path, destPt];
      const totalDist = calculatePathDistance(routePath);
      const distKm = (totalDist / 1000).toFixed(3);
      const mins = Math.max(1, Math.round((totalDist / 1000) / 4.5 * 60));

      calculatedRoutes.push({
        name: rt.name,
        distKm,
        mins,
        destName
      });

      const polyline = L.polyline(routePath, {
        color: idx === 0 ? '#14919B' : '#94a3b8',
        weight: idx === 0 ? 6 : 4,
        opacity: idx === 0 ? 1.0 : 0.5,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);

      currentRouteLayers.push(polyline);
    });

    const group = L.featureGroup(currentRouteLayers);
    map.fitBounds(group.getBounds(), { padding: [50, 50] });

    selectRouteOption(0);

    const routeBanner = document.getElementById('route-banner');
    if (routeBanner) routeBanner.classList.remove('hidden');

  } else {
    alert("Data jalan GeoJSON belum dimuatkan sepenuhnya.");
  }
}

function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calculatePathDistance(pathCoords) {
  let totalDist = 0;
  for (let i = 0; i < pathCoords.length - 1; i++) {
    totalDist += getHaversineDistance(
      pathCoords[i][0], pathCoords[i][1],
      pathCoords[i+1][0], pathCoords[i+1][1]
    );
  }
  return totalDist;
}

function setupRoutingSystem() {
  const navBtn = document.getElementById('map-navigate-btn');
  const navModal = document.getElementById('nav-modal');
  const closeNavModal = document.getElementById('close-nav-modal');
  const calcRouteBtn = document.getElementById('calc-route-btn');
  const routeBanner = document.getElementById('route-banner');
  const clearRouteBtn = document.getElementById('clear-route-btn');
  const routeDropdown = document.getElementById('route-selector-dropdown');

  const startInput = document.getElementById('route-start-input');
  const startResults = document.getElementById('route-start-results');
  const endInput = document.getElementById('route-end-input');
  const endResults = document.getElementById('route-end-results');

  let selectedStart = { type: 'CURRENT', id: 'CURRENT_LOCATION', name: '📍 Lokasi Semasa Saya' };
  let selectedEnd = null;

  if (!navBtn) return;

  function setupSearchFilter(inputEl, resultsEl, onSelect) {
    if (!inputEl || !resultsEl) return;

    inputEl.addEventListener('focus', () => renderSuggestions('', resultsEl, onSelect));
    inputEl.addEventListener('input', (e) => renderSuggestions(e.target.value.trim(), resultsEl, onSelect));

    document.addEventListener('click', (e) => {
      if (!inputEl.contains(e.target) && !resultsEl.contains(e.target)) {
        resultsEl.classList.add('hidden');
      }
    });
  }

  function renderSuggestions(query, resultsEl, onSelect) {
    const entities = getAllEntities();
    const queryLower = query.toLowerCase();

    let items = [];
    if (!query || 'lokasi semasa saya'.includes(queryLower)) {
      items.push({ id: 'CURRENT_LOCATION', name: '📍 Lokasi Semasa Saya', type: 'CURRENT' });
    }

    const filteredEntities = entities.filter(e => 
      (e.name && e.name.toLowerCase().includes(queryLower)) ||
      (e.buildingName && e.buildingName.toLowerCase().includes(queryLower)) ||
      (e.category && e.category.toLowerCase().includes(queryLower))
    );

    items = [...items, ...filteredEntities];

    if (items.length === 0) {
      resultsEl.innerHTML = `<div style="padding:10px; color:#64748b; font-size:12px;">Tiada lokasi dijumpai</div>`;
    } else {
      resultsEl.innerHTML = items.map(item => `
        <div class="route-search-item" data-id="${item.id}" data-type="${item.type}" style="padding:8px 12px; cursor:pointer; border-bottom:1px solid #f1f5f9; font-size:13px; text-align:left;">
          <strong>${item.name}</strong> ${item.type !== 'CURRENT' ? `<small style="color:#64748b;">(${item.type})</small>` : ''}
          ${item.buildingName ? `<br><span style="font-size:10px; color:#94a3b8;">${item.buildingName}</span>` : ''}
        </div>
      `).join('');
    }

    resultsEl.classList.remove('hidden');

    resultsEl.querySelectorAll('.route-search-item').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.dataset.id;
        const type = el.dataset.type;
        const selected = items.find(i => i.id === id && i.type === type);
        
        onSelect(selected);
        resultsEl.classList.add('hidden');
      });
    });
  }

  navBtn.addEventListener('click', () => {
    if (startInput) startInput.value = '📍 Lokasi Semasa Saya';
    if (endInput) endInput.value = '';
    selectedStart = { type: 'CURRENT', id: 'CURRENT_LOCATION', name: '📍 Lokasi Semasa Saya' };
    selectedEnd = null;

    navModal.classList.remove('hidden');
  });

  setupSearchFilter(startInput, startResults, (item) => {
    selectedStart = item;
    if (startInput) startInput.value = item.name;
  });

  setupSearchFilter(endInput, endResults, (item) => {
    selectedEnd = item;
    if (endInput) endInput.value = item.name;
  });

  closeNavModal?.addEventListener('click', () => navModal.classList.add('hidden'));

  calcRouteBtn?.addEventListener('click', () => {
    if (!selectedStart || !selectedEnd) {
      alert("Sila pilih lokasi permulaan dan destinasi.");
      return;
    }

    if (selectedStart.id === selectedEnd.id && selectedStart.type === selectedEnd.type) {
      alert("Sila pilih lokasi permulaan dan destinasi yang berbeza.");
      return;
    }

    const entities = getAllEntities();
    let destName = selectedEnd.name;

    navModal.classList.add('hidden');

    const resolveCoords = (target, callback) => {
      if (target.type === 'CURRENT' || target.id === 'CURRENT_LOCATION') {
        promptLocationPermission((userPos) => {
          if (userPos) callback(userPos);
          else alert("Lokasi semasa tidak dapat ditemui. Sila benarkan akses GPS.");
        });
      } else {
        const found = entities.find(e => e.id === target.id && e.type === target.type);
        if (found && found.lat && found.lng) {
          callback({ lat: found.lat, lng: found.lng });
        } else {
          alert(`Koordinat bagi "${target.name}" tidak dijumpai.`);
        }
      }
    };

    resolveCoords(selectedStart, (fromCoords) => {
      resolveCoords(selectedEnd, (toCoords) => {
        if (fromCoords && toCoords) {
          drawRoute(fromCoords, toCoords, destName);
        }
      });
    });
  });

  routeDropdown?.addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10);
    selectRouteOption(idx);
  });

  clearRouteBtn?.addEventListener('click', () => {
    clearRoute();
    if (searchRadiusCircle) map.removeLayer(searchRadiusCircle);
    if (routeBanner) routeBanner.classList.add('hidden');
  });
}

document.addEventListener('DOMContentLoaded', initMap);