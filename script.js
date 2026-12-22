let map;
let useKilometers = true;
let savedLocations = [];
let measurePoints = [];
let isMeasuring = false;
let darkMode = true;
let currentLocation = null; // The place shown in the panels: { lat, lng, name }
let marker;
let currentRoute = null; // GeoJSON line of the latest route
let styleReady = false;

// These will be populated by the Go backend
let MAPBOX_ACCESS_TOKEN = '';

/**
 * 1. INITIALIZATION & CONFIG
 */

async function loadConfig() {
    try {
        const response = await fetch('/api/config');
        if (!response.ok) {
            // 503 comes from the Go server; anything else means the server isn't there
            showMapError(response.status === 503
                ? "The map needs a Mapbox token. Set MAPBOX_TOKEN on the server and restart it."
                : "The map can't load here because the GeoPulse server isn't running.");
            return;
        }

        const config = await response.json();
        
        MAPBOX_ACCESS_TOKEN = config.mapbox_token;
        
        initMap();
    } catch (err) {
        console.error("Could not load config from Go backend:", err);
        showMapError("The map could not be loaded. Check your connection and refresh the page.");
    }
}

/** Replaces the map with a message that stays until the page is refreshed. */
function showMapError(message) {
    const overlay = document.getElementById("loading-overlay");
    overlay.querySelector(".loader").style.display = "none";
    overlay.querySelector("p").textContent = message;
    overlay.setAttribute("role", "alert");
    overlay.style.display = "flex";
}

document.addEventListener('DOMContentLoaded', () => {
    loadSavedLocations();
    setupEventListeners();
    loadConfig(); // The entry point is now loadConfig
    
    // Set initial UI state
    document.getElementById("unit-btn").textContent = useKilometers ? "KM" : "MI";
    document.querySelector("#mode-toggle i").className = darkMode ? "fas fa-moon" : "fas fa-sun";
});

function initMap() {
    if (!MAPBOX_ACCESS_TOKEN) return;

    mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;
    map = new mapboxgl.Map({
        container: 'map',
        style: 'mapbox://styles/mapbox/dark-v10',
        center: [36.817223, -1.286389], // [lng, lat]
        zoom: 8,
        pitch: 60,
        bearing: 0
    });

    const loadingOverlay = document.getElementById("loading-overlay");
    loadingOverlay.style.display = "flex";

    // Changing the map style removes the route, so it is drawn again for each style
    map.on('style.load', () => {
        styleReady = true;
        showRoute();
    });

    map.on('load', () => {
        loadingOverlay.style.display = "none";
        setupMapEvents();
    });

    map.on('error', ({ error }) => {
        console.error("Mapbox error:", error);
        if (error?.status === 401 || error?.status === 403) {
            showMapError("Mapbox rejected the token. Check that it is valid and allows this website.");
        }
    });

    checkUrlForLocation();
}

/**
 * 2. EVENT LISTENERS
 */

function setupMapEvents() {
    map.on('click', (e) => {
        const latitude = e.lngLat.lat;
        const longitude = e.lngLat.lng;
        selectLocation(latitude, longitude);
        
        if (isMeasuring && measurePoints.length < 2) {
            measurePoints.push([latitude, longitude]);
            if (measurePoints.length === 2) {
                document.getElementById("point1-lat").value = measurePoints[0][0];
                document.getElementById("point1-lng").value = measurePoints[0][1];
                document.getElementById("point2-lat").value = measurePoints[1][0];
                document.getElementById("point2-lng").value = measurePoints[1][1];
                
                const distance = calculateDistance(
                    measurePoints[0][0], measurePoints[0][1],
                    measurePoints[1][0], measurePoints[1][1]
                );
                displayDistance(distance);
                measurePoints = [];
                isMeasuring = false;
                showNotification("Distance calculated from the two selected map points.", "success");
            }
        }
    });
}

function setupEventListeners() {
    document.getElementById("search-button").addEventListener("click", () => {
        const locationInput = document.getElementById("location-input").value;
        if (locationInput) searchLocation(locationInput);
    });
    
    document.getElementById("location-input").addEventListener("keypress", (e) => {
        if (e.key === "Enter") {
            const locationInput = document.getElementById("location-input").value;
            if (locationInput) searchLocation(locationInput);
        }
    });

    document.getElementById("voice-button").addEventListener("click", startVoiceRecognition);
    setupModal("help-button", "help-modal");
    setupModal("share-location", "share-modal", () => {
        if (!currentLocation) {
            showNotification("Choose a place on the map first.", "warning");
            return false;
        }
        document.getElementById("share-url").value = shareLink();
        return true;
    });
    setupModal("export-locations", "export-modal", () => {
        if (!savedLocations.length) showNotification("Save a location first, then export it.", "warning");
        return savedLocations.length > 0;
    });
    document.getElementById("copy-link").addEventListener("click", copyShareLink);
    document.querySelectorAll("[data-share]").forEach((button) => {
        button.addEventListener("click", () => shareTo(button.dataset.share));
    });
    document.querySelectorAll("[data-export]").forEach((button) => {
        button.addEventListener("click", () => exportLocations(button.dataset.export));
    });

    document.getElementById("unit-btn").addEventListener("click", () => {
        useKilometers = !useKilometers;
        document.getElementById("unit-btn").textContent = useKilometers ? "KM" : "MI";
    });

    document.getElementById("mode-toggle").addEventListener("click", () => {
        darkMode = !darkMode;
        document.body.classList.toggle("light-mode");
        if (map) {
            styleReady = false;
            // Without diff: false, Mapbox may not report when the new style is ready
            map.setStyle(darkMode ? 'mapbox://styles/mapbox/dark-v10' : 'mapbox://styles/mapbox/light-v10', { diff: false });
        }
        document.querySelector("#mode-toggle i").className = darkMode ? "fas fa-moon" : "fas fa-sun";
    });

    document.getElementById("center-btn").addEventListener("click", centerOnUserLocation);
    document.getElementById("tilt-up").addEventListener("click", () => adjustPitch(10));
    document.getElementById("tilt-down").addEventListener("click", () => adjustPitch(-10));
    document.getElementById("calculate-route").addEventListener("click", calculateRoute);

    document.querySelectorAll(".route-type").forEach((button) => {
        button.addEventListener("click", () => {
            document.querySelectorAll(".route-type").forEach((routeButton) => {
                routeButton.classList.remove("active");
            });
            button.classList.add("active");
        });
    });

    document.getElementById("distance-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const lat1 = Number(document.getElementById("point1-lat").value);
        const lng1 = Number(document.getElementById("point1-lng").value);
        const lat2 = Number(document.getElementById("point2-lat").value);
        const lng2 = Number(document.getElementById("point2-lng").value);

        if (!areValidCoordinates(lat1, lng1) || !areValidCoordinates(lat2, lng2)) {
            showNotification("Enter valid latitude and longitude values.", "warning");
            return;
        }

        displayDistance(calculateDistance(lat1, lng1, lat2, lng2));
    });

    document.getElementById("use-map-points").addEventListener("click", () => {
        measurePoints = [];
        isMeasuring = true;
        showNotification("Click two points on the map to calculate their distance.", "info");
    });
    
    // Save location
    document.getElementById("save-location").addEventListener("click", () => {
        if (!currentLocation) {
            showNotification("No location selected to save", "warning");
            return;
        }
        saveLocation(currentLocation.lat, currentLocation.lng, currentLocation.name);
    });
}

/**
 * 3. CORE API FUNCTIONS (Now using variables from Go)
 */

/** Marks a place on the map and fills the panels with its details. */
function selectLocation(lat, lng) {
    // Clicks on a zoomed-out map can fall outside -180 to 180
    if (Math.abs(lng) > 180) lng = ((lng + 180) % 360 + 360) % 360 - 180;
    lat = Number(lat.toFixed(6));
    lng = Number(lng.toFixed(6));
    currentLocation = { lat, lng, name: `${lat.toFixed(4)}, ${lng.toFixed(4)}` };
    if (map) {
        marker ??= new mapboxgl.Marker({ color: "#e53e3e" });
        marker.setLngLat([lng, lat]).addTo(map);
    }
    displayCoordinates(lat, lng);
    fetchLocationInsights(currentLocation);
    fetchElevation(currentLocation);
}

function searchLocation(location) {
    if (!MAPBOX_ACCESS_TOKEN) {
        showNotification("Waiting for API connection...", "warning");
        return;
    }

    const loadingOverlay = document.getElementById("loading-overlay");
    loadingOverlay.style.display = "flex";
    
    fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(location)}.json?access_token=${MAPBOX_ACCESS_TOKEN}`)
        .then(response => response.json())
        .then(data => {
            loadingOverlay.style.display = "none";
            if (data.features && data.features.length > 0) {
                const [longitude, latitude] = data.features[0].geometry.coordinates;
                map.flyTo({ center: [longitude, latitude], zoom: 12, pitch: 45, essential: true });
                selectLocation(latitude, longitude);
            } else {
                showNotification("Location not found!", "warning");
            }
        })
        .catch(error => {
            loadingOverlay.style.display = "none";
            showNotification("Search error!", "error");
        });
}

// Slow replies are ignored if another place has been chosen since
function fetchLocationInsights(place) {
    const { lat, lng } = place;
    const isCurrent = () => place === currentLocation;

    // Reverse Geocoding
    document.getElementById("insight-location").textContent = "Location: Loading...";
    fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${MAPBOX_ACCESS_TOKEN}`)
        .then(response => response.json())
        .then(data => {
            const name = data.features[0]?.place_name;
            if (name) place.name = name;
            if (isCurrent()) document.getElementById("insight-location").textContent = `Location: ${name || "Unknown Location"}`;
        })
        .catch(() => {
            if (isCurrent()) document.getElementById("insight-location").textContent = "Location: Unavailable";
        });

    // The server keeps the OpenWeather key private and proxies this request.
    fetch(`/api/weather?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`)
        .then(response => {
            if (!response.ok) throw new Error("Weather service unavailable");
            return response.json();
        })
        .then(data => {
            if (!isCurrent()) return;
            document.getElementById("insight-weather").textContent = `Weather: ${data.main.temp}°C, ${data.weather[0].description}`;
            document.getElementById("insight-timezone").textContent = `Timezone: ${formatTimezone(data.timezone)}`;
        })
        .catch(() => {
            if (!isCurrent()) return;
            document.getElementById("insight-weather").textContent = "Weather: Unavailable";
            document.getElementById("insight-timezone").textContent = "Timezone: Unavailable";
        });
}

/** Turns an offset in seconds into text such as "UTC+3" or "UTC-3:30". */
function formatTimezone(seconds) {
    const total = Math.round(Math.abs(seconds) / 60);
    const minutes = total % 60;
    return `UTC${seconds < 0 ? "-" : "+"}${Math.floor(total / 60)}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
}

function fetchElevation(place) {
    const show = (text) => {
        if (place === currentLocation) document.getElementById("elevation").textContent = `Elevation: ${text}`;
    };
    fetch(`https://api.mapbox.com/v4/mapbox.mapbox-terrain-v2/tilequery/${place.lng},${place.lat}.json?access_token=${MAPBOX_ACCESS_TOKEN}`)
        .then(response => response.json())
        .then(data => {
            const elevation = data.features?.find(f => f.properties.ele !== undefined)?.properties.ele;
            if (elevation === undefined) show("Not available");
            else show(useKilometers ? `${elevation.toFixed(1)} m` : `${(elevation * 3.28084).toFixed(1)} ft`);
        })
        .catch(() => show("Not available"));
}

/**
 * 4. UTILITY FUNCTIONS
 */

function displayCoordinates(latitude, longitude) {
    document.getElementById("latitude").textContent = `Latitude: ${latitude.toFixed(6)}`;
    document.getElementById("longitude").textContent = `Longitude: ${longitude.toFixed(6)}`;
}

function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = useKilometers ? 6371 : 3959; 
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function displayDistance(distance) {
    const unit = useKilometers ? "km" : "mi";
    document.getElementById("distance-value").textContent = `Distance: ${distance.toFixed(2)} ${unit}`;
}

function areValidCoordinates(lat, lng) {
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function adjustPitch(amount) {
    if (!map) return;
    map.setPitch(Math.max(0, Math.min(60, map.getPitch() + amount)));
}

function centerOnUserLocation() {
    if (!navigator.geolocation) {
        showNotification("Location services are not supported in this browser.", "warning");
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            map?.flyTo({ center: [longitude, latitude], zoom: 12, essential: true });
            selectLocation(latitude, longitude);
        },
        () => showNotification("Could not access your location.", "warning"),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
}

/** beforeOpen can return false to keep the window closed. */
function setupModal(buttonId, modalId, beforeOpen = () => true) {
    const button = document.getElementById(buttonId);
    const modal = document.getElementById(modalId);
    if (!button || !modal) return;
    
    const close = modal.querySelector(".close");
    button.addEventListener("click", () => {
        if (beforeOpen()) modal.style.display = "block";
    });
    close.addEventListener("click", () => modal.style.display = "none");
    window.addEventListener("click", (e) => { if (e.target === modal) modal.style.display = "none"; });
}

function showNotification(message, type = "info") {
    const container = document.getElementById("notification-container");
    const notification = document.createElement("div");
    notification.className = `notification ${type}`;
    notification.textContent = message;
    container.appendChild(notification);
    setTimeout(() => notification.remove(), 5000);
}

function saveLocation(lat, lng, name) {
    savedLocations.push({ lat, lng, name });
    localStorage.setItem('geopulseSavedLocations', JSON.stringify(savedLocations));
    updateSavedLocations();
    showNotification(`Location "${name}" saved!`, "success");
}

function updateSavedLocations() {
    const list = document.getElementById("saved-list");
    list.innerHTML = "";
    savedLocations.forEach((loc, index) => {
        const li = document.createElement("li");
        li.textContent = `${loc.name} (${loc.lat.toFixed(2)}, ${loc.lng.toFixed(2)})`;
        li.addEventListener("click", () => {
            map?.flyTo({ center: [loc.lng, loc.lat], zoom: 12 });
        });
        list.appendChild(li);
    });
}

function loadSavedLocations() {
    const stored = localStorage.getItem('geopulseSavedLocations');
    if (stored) {
        savedLocations = JSON.parse(stored);
        updateSavedLocations();
    }
}

/** Opens the place from a shared link such as /?lat=-1.28&lng=36.81. */
function checkUrlForLocation() {
    const params = new URLSearchParams(window.location.search);
    if (!params.get('lat') || !params.get('lng')) return;

    const lat = Number(params.get('lat'));
    const lng = Number(params.get('lng'));
    if (!areValidCoordinates(lat, lng)) {
        showNotification("This link has an invalid location.", "warning");
        return;
    }
    map.jumpTo({ center: [lng, lat], zoom: 12 });
    selectLocation(lat, lng);
}

/**
 * SHARING & EXPORT
 */

function shareLink() {
    const { lat, lng } = currentLocation;
    return `${window.location.origin}${window.location.pathname}?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
}

async function copyShareLink() {
    const input = document.getElementById("share-url");
    try {
        await navigator.clipboard.writeText(input.value);
        showNotification("Link copied.", "success");
    } catch {
        input.select();
        showNotification("Press Ctrl+C or Cmd+C to copy the link.", "info");
    }
}

function shareTo(service) {
    const link = encodeURIComponent(shareLink());
    const text = encodeURIComponent(`${currentLocation.name} on GeoPulse`);
    const addresses = {
        whatsapp: `https://wa.me/?text=${text}%20${link}`,
        x: `https://x.com/intent/tweet?text=${text}&url=${link}`,
        facebook: `https://www.facebook.com/sharer/sharer.php?u=${link}`,
    };
    window.open(addresses[service], "_blank", "noopener");
}

const EXPORTERS = {
    json: {
        type: "application/json",
        write: (places) => JSON.stringify(places, null, 2),
    },
    csv: {
        type: "text/csv",
        write: (places) => {
            // A leading quote stops spreadsheets from running a name as a formula
            const quote = (text) => `"${text.replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
            const rows = places.map(({ name, lat, lng }) => `${quote(name)},${lat},${lng}`);
            // The first character tells Excel that the file is UTF-8
            return `\uFEFF${["name,latitude,longitude", ...rows].join("\r\n")}\r\n`;
        },
    },
    kml: {
        type: "application/vnd.google-earth.kml+xml",
        write: (places) => {
            const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
            const escape = (text) => text.replace(/[&<>]/g, (character) => escapes[character]);
            const marks = places.map(({ name, lat, lng }) =>
                `    <Placemark><name>${escape(name)}</name><Point><coordinates>${lng},${lat}</coordinates></Point></Placemark>`);
            return [
                '<?xml version="1.0" encoding="UTF-8"?>',
                '<kml xmlns="http://www.opengis.net/kml/2.2">',
                '  <Document>',
                '    <name>GeoPulse locations</name>',
                ...marks,
                '  </Document>',
                '</kml>',
            ].join("\n");
        },
    },
};

function exportLocations(format) {
    const { type, write } = EXPORTERS[format];
    const places = savedLocations.map(({ name, lat, lng }) => ({ name: String(name ?? ""), lat, lng }));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([write(places)], { type }));
    link.download = `geopulse-locations.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/**
 * 5. ADVANCED FEATURES (Corrected for Security)
 */

function calculateRoute() {
    // SECURITY CHECK: Ensure keys are loaded before proceeding
    if (!MAPBOX_ACCESS_TOKEN) {
        showNotification("Route service is initializing...", "warning");
        return;
    }

    const start = document.getElementById("route-start").value;
    const end = document.getElementById("route-end").value;
    
    if (!start || !end) {
        showNotification("Please enter both start and destination", "warning");
        return;
    }
    
    const routeTypeEl = document.querySelector(".route-type.active");
    const routeType = routeTypeEl ? routeTypeEl.getAttribute("data-type") : "driving";
    
    // UI Feedback
    const routeBtn = document.getElementById("calculate-route");
    routeBtn.classList.add("button-loading");
    routeBtn.disabled = true;
    
    // Geocode both points using the fetched token
    Promise.all([
        fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(start)}.json?access_token=${MAPBOX_ACCESS_TOKEN}`).then(res => res.json()),
        fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(end)}.json?access_token=${MAPBOX_ACCESS_TOKEN}`).then(res => res.json())
    ])
    .then(([startData, endData]) => {
        if (!startData.features?.length || !endData.features?.length) {
            throw new Error("One or both locations could not be found.");
        }
        
        const startCoords = startData.features[0].geometry.coordinates;
        const endCoords = endData.features[0].geometry.coordinates;
        
        // Directions API call
        return fetch(`https://api.mapbox.com/directions/v5/mapbox/${routeType}/${startCoords[0]},${startCoords[1]};${endCoords[0]},${endCoords[1]}?steps=true&geometries=geojson&access_token=${MAPBOX_ACCESS_TOKEN}`)
            .then(res => res.json());
    })
    .then(routeData => {
        routeBtn.classList.remove("button-loading");
        routeBtn.disabled = false;
        
        if (!routeData.routes?.length) throw new Error("No route found.");
        
        const route = routeData.routes[0];
        drawRoute(route); // Helper to handle map layers
        displayRouteMetrics(route.distance, route.duration);
    })
    .catch(error => {
        routeBtn.classList.remove("button-loading");
        routeBtn.disabled = false;
        showNotification(error.message, "error");
    });
}

function startVoiceRecognition() {
    if (!('webkitSpeechRecognition' in window)) {
        showNotification("Voice recognition not supported in this browser.", "error");
        return;
    }
    
    const recognition = new webkitSpeechRecognition();
    recognition.lang = 'en-US';
    showNotification("Listening...", "info");
    
    recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        document.getElementById("location-input").value = transcript;
        searchLocation(transcript); // searchLocation already has the token check
    };
    
    recognition.start();
}

/**
 * 6. MAP LAYER HELPERS
 */

/** Adds the current route to the map, or updates it if it is already there. */
function showRoute() {
    if (!currentRoute || !styleReady) return;

    if (map.getSource('route')) {
        map.getSource('route').setData(currentRoute);
        return;
    }
    map.addSource('route', { 'type': 'geojson', 'data': currentRoute });
    map.addLayer({
        'id': 'route',
        'type': 'line',
        'source': 'route',
        'layout': { 'line-join': 'round', 'line-cap': 'round' },
        'paint': { 'line-color': '#FFD700', 'line-width': 5 }
    });
}

function drawRoute(route) {
    if (!map) return;

    currentRoute = { 'type': 'Feature', 'properties': {}, 'geometry': route.geometry };
    showRoute();

    // Zoom map to fit the route
    const bounds = route.geometry.coordinates.reduce((acc, coord) => {
        return acc.extend(coord);
    }, new mapboxgl.LngLatBounds(route.geometry.coordinates[0], route.geometry.coordinates[0]));
    
    map.fitBounds(bounds, { padding: 50 });
}

function displayRouteMetrics(distanceInMeters, durationInSeconds) {
    const routeDetails = document.getElementById("route-details");
    const distEl = document.getElementById("route-distance");
    const durEl = document.getElementById("route-duration");
    
    routeDetails.classList.remove("hidden");
    
    const km = distanceInMeters / 1000;
    const distanceStr = useKilometers ? `${km.toFixed(1)} km` : `${(km * 0.621).toFixed(1)} mi`;
    const durationStr = `${Math.floor(durationInSeconds / 3600)}h ${Math.round((durationInSeconds % 3600) / 60)}m`;
    
    distEl.textContent = `Distance: ${distanceStr}`;
    durEl.textContent = `Duration: ${durationStr}`;
}
