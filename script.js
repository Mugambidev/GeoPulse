let map;
let mapboxToken = "";
let styleReady = false;
let darkMode = true;
let useKilometers = true;
let place = null; // The place shown in the Place tab: { lat, lng, name, elevation }
let placeMarker;
let route = null; // The latest route: { distance, duration } in metres and seconds
let measurePoints = []; // Up to two { lat, lng }
let measureMarkers = [];
let savedLocations = [];
const lines = {}; // Lines drawn on the map by id, kept so they survive a style change

const $ = (id) => document.getElementById(id);

/**
 * START
 */

document.addEventListener("DOMContentLoaded", () => {
    savedLocations = readSavedLocations();
    showSavedLocations();
    showMeasurement();
    showUnits();
    showTheme();
    setupEventListeners();
    loadConfig();
});

async function loadConfig() {
    try {
        const response = await fetch("/api/config");
        if (!response.ok) {
            // 503 comes from the Go server; anything else means the server isn't there
            showMapMessage(response.status === 503
                ? "The map needs a Mapbox token. Set MAPBOX_TOKEN on the server and restart it."
                : "The map can't load here because the GeoPulse server isn't running.");
            return;
        }
        mapboxToken = (await response.json()).mapbox_token;
        initMap();
    } catch (error) {
        console.error("Could not start the map:", error);
        showMapMessage("The map could not be loaded. Check your connection and refresh the page.");
    }
}

function showMapMessage(message) {
    $("map-message").textContent = message;
    $("map-message").hidden = !message;
}

const mapStyle = () => `mapbox://styles/mapbox/${darkMode ? "dark" : "light"}-v10`;

function initMap() {
    mapboxgl.accessToken = mapboxToken;
    map = new mapboxgl.Map({ container: "map", style: mapStyle(), center: [36.817223, -1.286389], zoom: 8 });
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "bottom-right");

    // Changing the style removes added lines, so they are drawn again for each style
    map.on("style.load", () => {
        styleReady = true;
        Object.keys(lines).forEach(showLine);
    });
    map.once("load", () => showMapMessage(""));
    map.on("pitchend", () => $("tilt-btn").setAttribute("aria-pressed", map.getPitch() > 0));
    map.on("click", ({ lngLat }) => {
        const point = lngLat.wrap();
        if ($("measure").hidden) selectPlace(point.lat, point.lng);
        else addMeasurePoint(point);
    });
    map.on("error", ({ error }) => {
        console.error("Mapbox error:", error);
        if (error?.status === 401 || error?.status === 403) {
            showMapMessage("Mapbox rejected the token. Check that it is valid and allows this website.");
        }
    });
    openSharedPlace();
}

/**
 * CONTROLS
 */

const onClick = (id, action) => $(id).addEventListener("click", action);

function onSubmit(id, action) {
    $(id).addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = event.target.querySelector("[type=submit]");
        button.disabled = true;
        try {
            await action();
        } catch (error) {
            notify(error.message);
        } finally {
            button.disabled = false;
        }
    });
}

function setupEventListeners() {
    const tabs = [...document.querySelectorAll("[role=tab]")];
    tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => openTab(tab.getAttribute("aria-controls")));
        tab.addEventListener("keydown", ({ key }) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[key];
            if (!step) return;
            const next = tabs[(index + step + tabs.length) % tabs.length];
            next.focus();
            next.click();
        });
    });

    onSubmit("search-form", () => searchPlace($("location-input").value));
    if ("webkitSpeechRecognition" in window) {
        $("voice-button").hidden = false;
        onClick("voice-button", searchByVoice);
    }
    onClick("unit-btn", () => {
        useKilometers = !useKilometers;
        showUnits();
    });
    onClick("mode-toggle", () => {
        darkMode = !darkMode;
        showTheme();
        if (!map) return;
        styleReady = false;
        // Without diff: false, Mapbox may not report when the new style is ready
        map.setStyle(mapStyle(), { diff: false });
    });
    onClick("center-btn", showMyLocation);
    onClick("tilt-btn", () => map?.easeTo({ pitch: map.getPitch() > 0 ? 0 : 60 }));

    onClick("directions-here", () => {
        $("route-end").value = place.name;
        $("route-end").dataset.point = `${place.lng},${place.lat}`;
        openTab("directions");
        $("route-start").focus();
    });
    onClick("save-location", savePlace);
    onClick("share-location", () => showShare($("share").hidden));
    onClick("copy-link", copyShareLink);
    document.querySelectorAll("[data-share]").forEach((button) => {
        button.addEventListener("click", () => shareTo(button.dataset.share));
    });

    onSubmit("route-form", findRoute);
    // Typing replaces a place that was filled in from the map
    for (const id of ["route-start", "route-end"]) {
        $(id).addEventListener("input", () => delete $(id).dataset.point);
    }

    onClick("clear-route", () => {
        route = null;
        setLine("route", []);
        showRouteResult();
    });

    onSubmit("distance-form", () => {
        setMeasurePoints([readPoint("point-1"), readPoint("point-2")]);
        fitMap(measurePoints.map(({ lat, lng }) => [lng, lat]));
    });
    onClick("clear-measure", () => setMeasurePoints([]));

    document.querySelectorAll("[data-export]").forEach((button) => {
        button.addEventListener("click", () => exportLocations(button.dataset.export));
    });
}

function openTab(name) {
    document.querySelectorAll("[role=tab]").forEach((tab) => {
        const isOpen = tab.getAttribute("aria-controls") === name;
        tab.setAttribute("aria-selected", isOpen);
        $(tab.getAttribute("aria-controls")).hidden = !isOpen;
    });
    $("map").classList.toggle("measuring", name === "measure");
}

function showTheme() {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    document.querySelector("#mode-toggle i").className = darkMode ? "fas fa-sun" : "fas fa-moon";
}

function showUnits() {
    $("unit-btn").textContent = useKilometers ? "km" : "mi";
    $("unit-btn").setAttribute("aria-label", useKilometers ? "Switch to miles" : "Switch to kilometres");
    showElevation();
    showRouteResult();
    showMeasurement();
}

const formatDistance = (metres) =>
    useKilometers ? `${(metres / 1000).toFixed(1)} km` : `${(metres / 1609.344).toFixed(1)} mi`;

function notify(message) {
    const notice = document.createElement("p");
    notice.textContent = message;
    $("notifications").replaceChildren(notice);
    setTimeout(() => notice.remove(), 5000);
}

/**
 * MAP LINES
 */

function setLine(id, coordinates) {
    lines[id] = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } };
    showLine(id);
}

function showLine(id) {
    if (!map || !styleReady) return;
    if (map.getSource(id)) {
        map.getSource(id).setData(lines[id]);
        return;
    }
    map.addSource(id, { type: "geojson", data: lines[id] });
    map.addLayer({
        id,
        type: "line",
        source: id,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": darkMode ? "#ffd54a" : "#234a9c", "line-width": 5 },
    });
}

function fitMap(coordinates) {
    const bounds = new mapboxgl.LngLatBounds(coordinates[0], coordinates[0]);
    coordinates.forEach((coordinate) => bounds.extend(coordinate));
    map.fitBounds(bounds, { padding: 60, maxZoom: 15 });
}

/**
 * PLACES
 */

async function getJSON(address) {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
    return response.json();
}

const geocode = (query) =>
    getJSON(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${mapboxToken}`);

/** Returns the best match for some text: { name, lng, lat }. */
async function findPlace(text) {
    if (!map) throw new Error("The map isn't ready yet.");
    let result;
    try {
        result = await geocode(text);
    } catch {
        throw new Error("Search isn't available right now. Try again.");
    }
    if (!result.features?.length) throw new Error(`Couldn't find "${text}".`);
    const [{ place_name: name, geometry: { coordinates: [lng, lat] } }] = result.features;
    return { name, lng, lat };
}

async function searchPlace(text) {
    const { lat, lng, name } = await findPlace(text);
    showPlace(lat, lng, name);
}

function searchByVoice() {
    const recognition = new webkitSpeechRecognition();
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
        $("location-input").value = event.results[0][0].transcript;
        $("search-form").requestSubmit();
    };
    recognition.onerror = () => notify("Couldn't hear that. Try again or type the place.");
    recognition.start();
    notify("Listening...");
}

function showMyLocation() {
    if (!navigator.geolocation) {
        notify("This browser can't share your location.");
        return;
    }
    navigator.geolocation.getCurrentPosition(
        ({ coords }) => showPlace(coords.latitude, coords.longitude),
        () => notify("Couldn't get your location. Check that this site is allowed to use it."),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
}

/** Moves the map to a place and shows its details. */
function showPlace(lat, lng, name) {
    map?.flyTo({ center: [lng, lat], zoom: 12 });
    selectPlace(lat, lng, name);
}

/** Marks a place on the map and fills in the Place tab. */
function selectPlace(lat, lng, name) {
    lat = Number(lat.toFixed(6));
    lng = Number(lng.toFixed(6));
    const selected = { lat, lng, name: name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`, elevation: undefined };
    place = selected;

    if (map) {
        placeMarker ??= new mapboxgl.Marker({ color: "#e53e3e" });
        placeMarker.setLngLat([lng, lat]).addTo(map);
    }
    $("place-empty").hidden = true;
    $("place-details").hidden = false;
    $("place-name").textContent = selected.name;
    $("coordinates").textContent = `${lat}, ${lng}`;
    for (const id of ["weather", "timezone", "elevation"]) $(id).textContent = "...";
    showShare(false);
    openTab("place");

    // Slow replies are ignored if another place has been chosen since
    const load = async (request, show, fail) => {
        const data = await request.catch(() => null);
        if (place !== selected) return;
        try {
            show(data);
        } catch {
            fail();
        }
    };
    if (!name) {
        load(geocode(`${lng},${lat}`), (data) => {
            selected.name = data.features[0].place_name;
            $("place-name").textContent = selected.name;
        }, () => {});
    }
    load(getJSON(`/api/weather?lat=${lat}&lng=${lng}`), (data) => {
        $("weather").textContent = `${Math.round(data.main.temp)}°C, ${data.weather[0].description}`;
        $("timezone").textContent = formatTimezone(data.timezone);
    }, () => {
        $("weather").textContent = "Not available";
        $("timezone").textContent = "Not available";
    });
    load(getJSON(`https://api.mapbox.com/v4/mapbox.mapbox-terrain-v2/tilequery/${lng},${lat}.json?layers=contour&limit=50&access_token=${mapboxToken}`), (data) => {
        // Each contour around the point is returned, and the highest is the closest to its height
        const heights = data.features.map((feature) => feature.properties.ele);
        selected.elevation = heights.length ? Math.max(...heights) : null;
        showElevation();
    }, () => {
        selected.elevation = null;
        showElevation();
    });
}

function showElevation() {
    const elevation = place?.elevation;
    if (elevation === undefined) return;
    if (elevation === null) $("elevation").textContent = "Not available";
    else $("elevation").textContent = useKilometers ? `${elevation} m` : `${Math.round(elevation * 3.28084)} ft`;
}

/** Turns an offset in seconds into text such as "UTC+3" or "UTC-3:30". */
function formatTimezone(seconds) {
    const total = Math.round(Math.abs(seconds) / 60);
    const minutes = total % 60;
    return `UTC${seconds < 0 ? "-" : "+"}${Math.floor(total / 60)}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
}

const areValidCoordinates = (lat, lng) =>
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/**
 * SHARING
 */

const shareLink = () => `${window.location.origin}${window.location.pathname}?lat=${place.lat}&lng=${place.lng}`;

/** Opens the place from a shared link such as /?lat=-1.28&lng=36.81. */
function openSharedPlace() {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("lat") || !params.get("lng")) return;
    const lat = Number(params.get("lat"));
    const lng = Number(params.get("lng"));
    if (!areValidCoordinates(lat, lng)) {
        notify("This link has an invalid location.");
        return;
    }
    map.jumpTo({ center: [lng, lat], zoom: 12 });
    selectPlace(lat, lng);
}

function showShare(isOpen) {
    $("share").hidden = !isOpen;
    $("share-location").setAttribute("aria-expanded", isOpen);
    if (isOpen) $("share-url").value = shareLink();
}

async function copyShareLink() {
    try {
        await navigator.clipboard.writeText($("share-url").value);
        notify("Link copied.");
    } catch {
        $("share-url").select();
        notify("Press Ctrl+C or Cmd+C to copy the link.");
    }
}

function shareTo(service) {
    const link = encodeURIComponent(shareLink());
    const text = encodeURIComponent(`${place.name} on GeoPulse`);
    const addresses = {
        whatsapp: `https://wa.me/?text=${text}%20${link}`,
        x: `https://x.com/intent/tweet?text=${text}&url=${link}`,
        facebook: `https://www.facebook.com/sharer/sharer.php?u=${link}`,
    };
    window.open(addresses[service], "_blank", "noopener");
}

/**
 * DIRECTIONS
 */

async function findRoute() {
    const [start, end] = await Promise.all(["route-start", "route-end"].map(async (id) => {
        if ($(id).dataset.point) return $(id).dataset.point;
        const { lng, lat } = await findPlace($(id).value);
        return `${lng},${lat}`;
    }));
    const type = document.querySelector("[name=route-type]:checked").value;
    const data = await getJSON(`https://api.mapbox.com/directions/v5/mapbox/${type}/${start};${end}?overview=full&geometries=geojson&access_token=${mapboxToken}`)
        .catch(() => ({}));
    if (!data.routes?.length) throw new Error("No route found between these places.");

    route = data.routes[0];
    showRouteResult();
    setLine("route", route.geometry.coordinates);
    fitMap(route.geometry.coordinates);
}

function showRouteResult() {
    $("clear-route").hidden = !route;
    if (!route) {
        $("route-result").textContent = "";
        return;
    }
    const minutes = Math.round(route.duration / 60);
    const hours = Math.floor(minutes / 60);
    $("route-result").textContent = `${hours ? `${hours} h ` : ""}${minutes % 60} min, ${formatDistance(route.distance)}`;
}

/**
 * MEASURING
 */

function addMeasurePoint({ lat, lng }) {
    // A third click starts a new measurement
    setMeasurePoints([...(measurePoints.length === 2 ? [] : measurePoints), { lat, lng }]);
}

function setMeasurePoints(points) {
    measurePoints = points;
    measureMarkers.forEach((marker) => marker.remove());
    measureMarkers = map ? points.map(({ lat, lng }) => {
        const element = document.createElement("div");
        element.className = "dot";
        return new mapboxgl.Marker({ element }).setLngLat([lng, lat]).addTo(map);
    }) : [];
    setLine("measure", points.length === 2 ? points.map(({ lat, lng }) => [lng, lat]) : []);
    showMeasurement();
}

function showMeasurement() {
    const [first, second] = measurePoints;
    $("measure-hint").textContent = [
        "Click two points on the map to measure the straight line between them.",
        "Now click the second point.",
        "Straight-line distance. Click the map to start again.",
    ][measurePoints.length];
    $("measure-result").textContent = second ? formatDistance(calculateDistance(first, second)) : "";
    $("clear-measure").hidden = !first;
}

/** Straight-line distance over the Earth's surface in metres (haversine formula). */
function calculateDistance(from, to) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const a = Math.sin(radians(to.lat - from.lat) / 2) ** 2 +
        Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(radians(to.lng - from.lng) / 2) ** 2;
    return 2 * 6371000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Reads "latitude, longitude" from a field. */
function readPoint(id) {
    if (!map) throw new Error("The map isn't ready yet.");
    const parts = $(id).value.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length !== 2 || !areValidCoordinates(...parts)) {
        throw new Error("Write each point as latitude, longitude. For example: -1.2864, 36.8172");
    }
    return { lat: parts[0], lng: parts[1] };
}

/**
 * SAVED PLACES
 */

function readSavedLocations() {
    try {
        const stored = JSON.parse(localStorage.getItem("geopulseSavedLocations"));
        return Array.isArray(stored) ? stored.filter(({ lat, lng }) => areValidCoordinates(lat, lng)) : [];
    } catch {
        return [];
    }
}

function savePlace() {
    const { lat, lng, name } = place;
    if (savedLocations.some((saved) => saved.lat === lat && saved.lng === lng)) {
        notify("This place is already saved.");
        return;
    }
    updateSavedLocations([...savedLocations, { lat, lng, name }]);
    notify("Saved.");
}

function updateSavedLocations(locations) {
    savedLocations = locations;
    localStorage.setItem("geopulseSavedLocations", JSON.stringify(locations));
    showSavedLocations();
}

function showSavedLocations() {
    $("saved-empty").hidden = savedLocations.length > 0;
    $("export").hidden = savedLocations.length === 0;
    $("saved-list").replaceChildren(...savedLocations.map((saved) => {
        const item = document.createElement("li");
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = saved.name;
        open.addEventListener("click", () => showPlace(saved.lat, saved.lng, saved.name));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon";
        remove.textContent = "✕";
        remove.setAttribute("aria-label", `Remove ${saved.name}`);
        remove.addEventListener("click", () => updateSavedLocations(savedLocations.filter((other) => other !== saved)));
        item.append(open, remove);
        return item;
    }));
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
