import { playNotificationSound, stopNotificationSound } from './notificationSound.js';
import { supabase, supabaseConfig } from './supabaseClient.js';
import { registerPushSubscription, unregisterPushSubscription } from './utils/pushService.js';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import './pullToRefresh.css';

const NativeLauncher = registerPlugin('FloatingLauncher');

if (Capacitor.isNativePlatform() && supabase) {
  const handledOAuthCallbacks = new Set();
  const handleOAuthCallback = async url => {
    let callbackUrl;
    try {
      callbackUrl = new URL(url);
    } catch {
      return;
    }
    if (callbackUrl.protocol !== 'com.famguard.app:' || callbackUrl.hostname !== 'callback') return;
    if (handledOAuthCallbacks.has(url)) return;
    handledOAuthCallbacks.add(url);

    const code = callbackUrl.searchParams.get('code');
    const oauthError = callbackUrl.searchParams.get('error_description') || callbackUrl.searchParams.get('error');
    try {
      if (oauthError) throw new Error(oauthError);
      if (!code) throw new Error('The Google sign-in callback did not include an authorization code.');
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) throw error;
      document.getElementById('overlay-root')?.replaceChildren();
      window.toast('Signed in with Google.');
    } catch (error) {
      window.toast(`Google sign-in failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await Browser.close().catch(error => {
        window.toast(`The sign-in browser could not be closed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  };

  void App.addListener('appUrlOpen', ({ url }) => handleOAuthCallback(url));
  void App.getLaunchUrl().then(launch => {
    if (launch?.url) return handleOAuthCallback(launch.url);
  }).catch(error => {
    window.toast(`The Google sign-in callback could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  });
}

const cloudStatus = document.getElementById('cloud-status');
const accountButton = document.getElementById('account-button');
const signOutButton = document.getElementById('sign-out-button');
const locationToggle = document.getElementById('route-toggle');
const locationCopy = document.getElementById('route-copy');
const locationStatus = document.getElementById('route-status');
const locationUpdateStatus = document.getElementById('location-update-status');
const shareLocationToggle = document.getElementById('share-location-toggle');
const homeLocationBadge = document.getElementById('home-location-badge');
const homeLocationStatus = document.getElementById('home-location-status');
const sosSoundSelect = document.getElementById('sos-sound-select');
const customSoundFile = document.getElementById('custom-sound-file');
const notificationPermissionStatus = document.getElementById('notification-permission-status');
const enableNotificationsButton = document.getElementById('enable-notifications');
const taskIds = new Set();
const calendarEventIds = new Set();
let user = null;
let profile = null;
let familyMembers = [];
let familyRequests = [];
let sharedLocations = [];
let communityPosts = [];
let taskQueue = Promise.resolve();
let calendarQueue = Promise.resolve();
let locationQueue = Promise.resolve();
let locationWatchId = null;
let locationStartSequence = 0;
let locationHeartbeatTimer = null;
let latestLocationCoordinates = null;
let lastLocationWriteAt = 0;
let alertChannel;
let familyChannel;
let familyRefreshTimer;
let sessionLoadSequence = 0;
let registeredPushUserId = null;
let profilePromptUserId = null;
let leaflet = null;
let liveMap = null;
let liveMapLoad = null;
let familyMarkerLayer = null;
let mapRenderSequence = 0;
let familyMessages = [];
let incomingSosAlerts = new Map();
let activeSosBannerId = null;
let currentSession = null;

function syncNativeOverlayState() {
  if (!Capacitor.isNativePlatform() || !supabaseConfig) return;
  const state = {
    apiUrl: supabaseConfig.url,
    anonKey: supabaseConfig.key,
    accessToken: currentSession?.access_token || '',
    userId: user?.id || '',
    profile: profile ? {
      displayName: profile.display_name,
      familyCode: profile.family_code,
      shareLocation: profile.share_location
    } : null,
    familyMembers: familyMembers.map(member => ({
      id: member.member_id,
      name: member.display_name,
      relationship: member.relationship,
      sharingLocation: member.sharing_location
    })),
    tasks: (window.famguardTasks || []).map(task => ({
      id: task.id,
      title: task.text,
      is_complete: task.done,
      scheduled_for: task.scheduledFor || null
    })),
    calendarEvents: (window.famguardCalendarEvents || []).map(event => ({
      id: event.id,
      title: event.title,
      event_date: event.date,
      event_type: event.type || 'family',
      is_recurring: Boolean(event.recurring),
      person_name: event.personName || null,
      event_time: event.time || null,
      event_end_time: event.endTime || null,
      event_description: event.description || null,
      event_location: event.location || null
    })),
    locations: sharedLocations.map(location => ({
      user_id: location.user_id,
      latitude: location.latitude,
      longitude: location.longitude,
      updated_at: location.updated_at
    })),
    posts: communityPosts.slice(0, 10).map(post => ({
      author_name: post.author_name,
      content: post.content,
      topic: post.topic
    })),
    trackingEnabled: Boolean(user && getLocationTrackingPreference(user.id))
  };
  void NativeLauncher.syncOverlayState({ state }).catch(error => {
    window.toast(`Floating window data could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

function setStatus(message) {
  cloudStatus.textContent = message;
}

function getLocationTrackingPreference(userId) {
  if (!userId) return false;
  try {
    const saved = localStorage.getItem(`famguard-location-tracking:${userId}`);
    return saved === null ? true : saved === 'true';
  } catch {
    return true;
  }
}

function setLocationTrackingPreference(enabled, userId = user?.id) {
  if (!userId) return;
  try {
    localStorage.setItem(`famguard-location-tracking:${userId}`, String(enabled));
  } catch {
    window.toast('The location tracking preference could not be saved on this device.');
  }
}

function soundPreferenceKey(userId = user?.id) {
  return `famguard-sos-sound:${userId || 'demo'}`;
}

function customSoundKey(userId = user?.id) {
  return `famguard-custom-sos-sound:${userId || 'demo'}`;
}

function getCustomSoundDataUrl() {
  try {
    return localStorage.getItem(customSoundKey()) || '';
  } catch {
    return '';
  }
}

function getSelectedSosSound() {
  const allowed = new Set(['urgent-siren', 'pulse-chime', 'radar-beep', 'gentle-bell', 'custom']);
  try {
    const saved = localStorage.getItem(soundPreferenceKey());
    if (allowed.has(saved)) return saved;
  } catch {}
  return allowed.has(profile?.notification_sound) ? profile.notification_sound : 'urgent-siren';
}

function initializeSosSoundPreference() {
  sosSoundSelect.value = getSelectedSosSound();
}

async function saveSosSoundPreference(sound) {
  const activeUserId = user?.id;
  try {
    localStorage.setItem(soundPreferenceKey(activeUserId), sound);
  } catch {
    window.toast('The sound preference could not be saved on this device.');
  }

  if (!activeUserId || !profile || !supabase) return;
  try {
    const { error } = await supabase.from('user_profiles')
      .update({ notification_sound: sound, updated_at: new Date().toISOString() })
      .eq('user_id', activeUserId);
    if (user?.id !== activeUserId) return;
    if (error) {
      window.toast(`The sound preference was saved on this device but not to your profile: ${error.message}`);
      return;
    }
    profile = { ...profile, notification_sound: sound };
  } catch (error) {
    if (user?.id === activeUserId) {
      window.toast(`The sound preference was saved on this device but not to your profile: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
}

function updateNotificationPermissionStatus() {
  if (!('Notification' in window)) {
    notificationPermissionStatus.textContent = 'Browser notifications are not supported here.';
    notificationPermissionStatus.className = 'notification-status denied';
    enableNotificationsButton.hidden = true;
    return;
  }

  const permission = Notification.permission;
  const pushReady = permission === 'granted' && user?.id && registeredPushUserId === user.id;
  notificationPermissionStatus.textContent = pushReady
    ? 'Browser notifications: granted. Background push is enabled.'
    : permission === 'granted' && user
      ? 'Browser notifications: granted. Set up background push for this device.'
      : `Browser notifications: ${permission}.`;
  notificationPermissionStatus.className = `notification-status ${permission === 'granted' ? 'granted' : permission === 'denied' ? 'denied' : 'pending'}`;
  enableNotificationsButton.hidden = Boolean(pushReady);
  enableNotificationsButton.textContent = permission === 'denied'
    ? 'How to enable notifications'
    : permission === 'granted' && user
      ? 'Enable Background Push'
      : 'Enable Notifications';
  enableNotificationsButton.disabled = false;
}

function updateLocationUi(enabled, message) {
  locationToggle.checked = enabled;
  locationCopy.textContent = enabled ? 'Location tracking is on' : 'Location tracking is off';
  locationStatus.textContent = enabled ? 'Location tracking is on' : 'Location tracking is off';
  locationUpdateStatus.textContent = message;
  homeLocationBadge.textContent = enabled ? 'On' : 'Off';
  homeLocationStatus.textContent = enabled
    ? profile?.share_location
      ? 'Tracking and family sharing are on. Only accepted members can see this device’s location.'
      : 'Tracking is on for this device. Its location is saved only to your account.'
    : 'Tracking is off. Turn it on from Locations when you want to save this device’s location.';
}

async function getLocationPosition(options = {}) {
  if (Capacitor.isNativePlatform()) {
    return Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000,
      ...options
    });
  }
  if (!window.isSecureContext || !navigator.geolocation) {
    throw new Error('Location tracking requires browser geolocation on a secure HTTPS page.');
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000,
      ...options
    });
  });
}

async function stopLocationTracking({ removeSaved = true, userId = user?.id } = {}) {
  locationStartSequence += 1;
  if (locationWatchId !== null) {
    if (Capacitor.isNativePlatform() && locationWatchId !== 'requesting') {
      await Geolocation.clearWatch({ id: locationWatchId }).catch(error => {
        window.toast(`Location tracking could not be stopped: ${error instanceof Error ? error.message : String(error)}`);
      });
    } else if (!Capacitor.isNativePlatform() && typeof locationWatchId === 'number' && navigator.geolocation) {
      navigator.geolocation.clearWatch(locationWatchId);
    }
  }
  if (locationHeartbeatTimer) clearInterval(locationHeartbeatTimer);
  locationHeartbeatTimer = null;
  latestLocationCoordinates = null;
  locationWatchId = null;
  lastLocationWriteAt = 0;
  updateLocationUi(false, 'Location tracking is off.');

  if (!removeSaved || !userId || !supabase) return;

  locationUpdateStatus.textContent = 'Tracking stopped. Removing the saved location…';
  const removeSavedLocation = async () => {
    const { error } = await supabase.from('locations').delete().eq('user_id', userId);
    if (error) throw new Error(error.message);
  };
  locationQueue = locationQueue.then(removeSavedLocation, removeSavedLocation);
  locationQueue = locationQueue.then(
    () => {
      locationUpdateStatus.textContent = 'Tracking stopped; the saved location was removed.';
    },
    error => {
      const message = error instanceof Error ? error.message : String(error);
      locationUpdateStatus.textContent = `Tracking stopped, but the saved location could not be removed: ${message}`;
      window.toast('Could not remove the saved location from Supabase.');
    }
  );
  await locationQueue;
  if (user?.id === userId) await loadFamilyLocations({ silent: true });
}

function queueLocationWrite(trackingUserId, coordinates) {
  const now = Date.now();
  if (now - lastLocationWriteAt < 30000) return;
  lastLocationWriteAt = now;
  const row = {
    user_id: trackingUserId,
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    updated_at: new Date(now).toISOString()
  };
  locationQueue = locationQueue.then(async () => {
    if (locationWatchId === null || user?.id !== trackingUserId) return;
    const { error } = await supabase.from('locations').upsert(row, { onConflict: 'user_id' });
    if (error) {
      void stopLocationTracking({ removeSaved: false });
      updateLocationUi(false, `Location update failed: ${error.message}`);
      window.toast(`Location update failed: ${error.message}`);
      return;
    }
    locationUpdateStatus.textContent = profile?.share_location
      ? `Location shared with accepted family at ${new Date(row.updated_at).toLocaleTimeString()}.`
      : `Location saved privately at ${new Date(row.updated_at).toLocaleTimeString()}.`;
    void loadFamilyLocations({ silent: true });
    syncNativeOverlayState();
  }).catch(error => {
    if (user?.id !== trackingUserId) return;
    const message = error instanceof Error ? error.message : String(error);
    void stopLocationTracking({ removeSaved: false });
    updateLocationUi(false, `Location update failed: ${message}`);
    window.toast(`Location update failed: ${message}`);
  });
}

async function startLocationTracking() {
  if (!supabase || !user) {
    updateLocationUi(false, 'Sign in to save this device’s location to your account.');
    window.toast('Sign in before starting location tracking.');
    return;
  }
  if (!profile) {
    updateLocationUi(false, 'Complete your profile before starting location tracking.');
    window.toast('Complete your profile before enabling location tracking.');
    return;
  }
  if (!Capacitor.isNativePlatform() && (!window.isSecureContext || !navigator.geolocation)) {
    updateLocationUi(false, 'Location tracking requires browser geolocation on a secure HTTPS page.');
    window.toast('Location tracking is unavailable in this browser or connection.');
    return;
  }
  if (locationWatchId !== null) return;

  const trackingUserId = user.id;
  const startSequence = ++locationStartSequence;
  lastLocationWriteAt = 0;
  latestLocationCoordinates = null;
  locationWatchId = 'requesting';
  updateLocationUi(true, 'Requesting location permission and a current location…');
  try {
    if (Capacitor.isNativePlatform()) {
      let permissions = await Geolocation.checkPermissions();
      if (permissions.location !== 'granted') {
        permissions = await Geolocation.requestPermissions({ permissions: ['location'] });
      }
      if (permissions.location !== 'granted') {
        throw new Error('Location permission was denied. Allow FamGuard location access in Android settings and try again.');
      }
    }

    const position = await getLocationPosition();
    if (locationStartSequence !== startSequence || user?.id !== trackingUserId) return;
    locationWatchId = 'requesting';
    latestLocationCoordinates = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude
    };
    queueLocationWrite(trackingUserId, latestLocationCoordinates);
    updateLocationUi(true, profile.share_location
      ? 'Current location acquired. Recent coordinates will be visible to accepted family members.'
      : 'Current location acquired and saved privately to your account.');

    const onPosition = nextPosition => {
      if (!nextPosition || locationWatchId === null || user?.id !== trackingUserId) return;
      latestLocationCoordinates = {
        latitude: nextPosition.coords.latitude,
        longitude: nextPosition.coords.longitude
      };
      queueLocationWrite(trackingUserId, latestLocationCoordinates);
    };
    const onError = error => {
      if (locationWatchId === null || user?.id !== trackingUserId) return;
      const message = error instanceof Error ? error.message : error.message || String(error);
      locationUpdateStatus.textContent = `Location error: ${message}`;
      window.toast(`Location error: ${message}`);
    };

    if (Capacitor.isNativePlatform()) {
      const watchId = await Geolocation.watchPosition({
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000
      }, (nextPosition, error) => {
        if (error) onError(error);
        else onPosition(nextPosition);
      });
      if (locationStartSequence !== startSequence || user?.id !== trackingUserId) {
        await Geolocation.clearWatch({ id: watchId });
        return;
      }
      locationWatchId = watchId;
    } else {
      locationWatchId = navigator.geolocation.watchPosition(onPosition, onError, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000
      });
    }

    locationHeartbeatTimer = setInterval(() => {
      if (locationWatchId !== null && user?.id === trackingUserId && latestLocationCoordinates) {
        queueLocationWrite(trackingUserId, latestLocationCoordinates);
      }
    }, 30000);
    setLocationTrackingPreference(true, trackingUserId);
    syncNativeOverlayState();
  } catch (error) {
    if (locationStartSequence !== startSequence) return;
    locationWatchId = null;
    setLocationTrackingPreference(false, trackingUserId);
    const message = error instanceof Error ? error.message : String(error);
    updateLocationUi(false, message);
    window.toast(message);
  }
}

const relationshipLabels = {
  mother: 'Mother',
  father: 'Father',
  guardian: 'Guardian',
  son: 'Son',
  daughter: 'Daughter',
  child: 'Child',
  sibling: 'Sibling',
  grandparent: 'Grandparent',
  spouse: 'Spouse / partner',
  friend: 'Friend',
  other: 'Other'
};

function relationshipLabel(value) {
  return relationshipLabels[value] || 'Family member';
}

function birthdayAndAge(value) {
  if (!value) return 'Not added (private)';
  const [year, month, day] = value.split('-').map(Number);
  const birthday = new Date(year, month - 1, day, 12);
  const today = new Date();
  let age = today.getFullYear() - year;
  if (today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day)) age -= 1;
  return `${birthday.toLocaleDateString()} · age ${age} (private)`;
}

function showInitialsInsteadOfPhotos() {
  return document.getElementById('show-initials-toggle')?.checked ?? true;
}

function initialsFor(name) {
  return (name || 'FamGuard').trim().split(/\s+/).slice(0, 2)
    .map(part => part[0] || '').join('').toUpperCase() || 'FG';
}

function usableAvatarUrl(value, { allowBlob = false } = {}) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' || allowBlob && url.protocol === 'blob:'
      ? url.href
      : '';
  } catch {
    return '';
  }
}

const signedAvatarUrlCache = new Map();

async function createSignedAvatarUrl(path) {
  if (!supabase) return '';
  const cached = signedAvatarUrlCache.get(path);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  try {
    const expiresIn = 60 * 60 * 24 * 365;
    const { data, error } = await supabase.storage.from('family-avatars').createSignedUrl(path, expiresIn);
    if (error) throw error;
    if (!data?.signedUrl) throw new Error('Supabase did not return a signed profile photo URL.');
    const signedUrl = new URL(data.signedUrl);
    signedUrl.searchParams.set('t', String(Date.now()));
    const result = signedUrl.href;
    signedAvatarUrlCache.set(path, { url: result, expiresAt: Date.now() + expiresIn * 1000 - 60000 });
    return result;
  } catch (error) {
    console.error('Could not create a signed profile photo URL.', error);
    return '';
  }
}

async function getSignedAvatarUrl(avatarUrl) {
  if (!supabase || typeof avatarUrl !== 'string') return '';
  let url;
  try {
    url = new URL(avatarUrl);
  } catch {
    return '';
  }
  const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/family-avatars\/(.+)$/);
  if (!match) return '';

  let path;
  try {
    path = match[1].split('/').map(decodeURIComponent).join('/');
  } catch (error) {
    console.error('Could not decode the profile photo storage path.', error);
    return '';
  }
  return createSignedAvatarUrl(path);
}

function renderAvatar(element, name, avatarUrl, { forcePhoto = false } = {}) {
  if (!element) return;
  const initials = initialsFor(name);
  const imageUrl = !forcePhoto && showInitialsInsteadOfPhotos()
    ? ''
    : usableAvatarUrl(avatarUrl, { allowBlob: forcePhoto });
  element.replaceChildren();
  element.classList.toggle('has-photo', Boolean(imageUrl));
  if (!imageUrl) {
    element.textContent = initials;
    return;
  }
  const image = document.createElement('img');
  image.src = imageUrl;
  image.alt = `${name || 'Family member'} profile photo`;
  image.loading = 'lazy';
  image.addEventListener('load', () => {
    if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
  }, { once: true });
  image.addEventListener('error', () => {
    if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
    if (!imageUrl.startsWith('blob:') && image.dataset.signedFallback === 'active') {
      element.classList.remove('has-photo');
      element.replaceChildren(document.createTextNode(initials));
      return;
    }
    if (!imageUrl.startsWith('blob:') && !image.dataset.signedFallback) {
      image.dataset.signedFallback = 'pending';
      void getSignedAvatarUrl(avatarUrl).then(signedUrl => {
        if (image.parentElement !== element) return;
        if (signedUrl && signedUrl !== imageUrl) {
          image.dataset.signedFallback = 'active';
          image.src = signedUrl;
          return;
        }
        element.classList.remove('has-photo');
        element.replaceChildren(document.createTextNode(initials));
      });
      return;
    }
    element.classList.remove('has-photo');
    element.replaceChildren(document.createTextNode(initials));
  });
  element.append(image);
}

async function compressAvatar(file) {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file for your profile photo.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Choose a photo smaller than 12 MB.');
  let image;
  if (typeof createImageBitmap === 'function') {
    image = await createImageBitmap(file);
  } else {
    image = await new Promise((resolve, reject) => {
      const element = new Image();
      const objectUrl = URL.createObjectURL(file);
      element.onload = () => resolve(element);
      element.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('The selected photo could not be opened.'));
      };
      element.src = objectUrl;
    });
  }
  try {
    const size = Math.min(image.width, image.height);
    const sourceX = Math.floor((image.width - size) / 2);
    const sourceY = Math.floor((image.height - size) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare the profile photo.');
    context.drawImage(image, sourceX, sourceY, size, size, 0, 0, 512, 512);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob) throw new Error('Your browser could not compress the profile photo.');
    return blob;
  } finally {
    image.close?.();
    if (image.src?.startsWith('blob:')) URL.revokeObjectURL(image.src);
  }
}

async function uploadAvatar(userId, blob) {
  const path = `${userId}/avatar.jpg`;
  const { error } = await supabase.storage.from('family-avatars').upload(path, blob, {
    cacheControl: '0',
    contentType: 'image/jpeg',
    upsert: true
  });
  if (error) {
    console.error('Supabase profile photo upload failed.', { bucket: 'family-avatars', path, error });
    throw new Error(`Profile photo upload failed: ${error.message}`);
  }
  signedAvatarUrlCache.delete(path);
  const { data } = supabase.storage.from('family-avatars').getPublicUrl(path);
  if (!data?.publicUrl) {
    console.error('Supabase did not return a public profile photo URL.', { bucket: 'family-avatars', path });
    const signedUrl = await createSignedAvatarUrl(path);
    if (!signedUrl) throw new Error('Profile photo uploaded, but Supabase could not provide a usable photo URL.');
    return signedUrl;
  }
  const publicUrl = new URL(data.publicUrl);
  publicUrl.searchParams.set('t', String(Date.now()));
  return publicUrl.href;
}

function renderProfile() {
  const displayName = profile?.display_name || '';
  document.getElementById('profile-name').textContent = profile?.display_name || 'Sign in to set up your profile.';
  document.getElementById('profile-role').textContent = profile ? relationshipLabel(profile.relationship) : '—';
  document.getElementById('profile-email').textContent = user?.email || '—';
  document.getElementById('profile-phone').textContent = profile?.phone || 'Not added (private)';
  document.getElementById('profile-birthday-age').textContent = birthdayAndAge(profile?.birth_date);
  document.getElementById('family-code').textContent = profile?.family_code || 'Available after profile setup';
  document.getElementById('copy-family-code').disabled = !profile?.family_code;
  shareLocationToggle.checked = Boolean(profile?.share_location);
  shareLocationToggle.disabled = !user || !profile;
  document.querySelector('.welcome-copy .eyebrow').textContent = displayName
    ? `WELCOME, ${displayName.toLocaleUpperCase()}`
    : 'WELCOME TO FAMGUARD';
  document.querySelector('.welcome-copy p').textContent = 'Connect with trusted people and choose what you share.';
  renderAvatar(document.querySelector('.family-mini .mini-avatar'), displayName, profile?.avatar_url);
  renderAvatar(document.getElementById('family-profile-avatar'), displayName, profile?.avatar_url);
  renderAvatar(document.getElementById('settings-avatar-preview'), displayName, profile?.avatar_url);
  document.querySelector('.family-mini strong').textContent = displayName || 'FamGuard member';
  document.querySelector('.family-mini small').textContent = profile ? relationshipLabel(profile.relationship) : 'Complete your profile';
  initializeSosSoundPreference();
}

function openProfileDialog({ required = false } = {}) {
  if (!user || !supabase) {
    window.toast('Sign in before setting up a profile.');
    return;
  }

  const dialogUser = user;
  const today = new Date();
  const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  let selectedAvatarBlob = null;
  let removeAvatar = false;
  window.modal({
    title: required ? 'Set up your FamGuard profile' : 'Edit your profile',
    description: 'Your phone and birthday stay private. Family members only see your name and role.',
    content: '<div class="avatar-picker"><div class="avatar profile-avatar-preview" id="profile-avatar-dialog-preview">FG</div><div><span class="eyebrow">Profile photo (optional)</span><div class="avatar-controls"><button class="btn-secondary" type="button" id="choose-profile-photo">Choose photo</button><button class="btn-secondary" type="button" id="take-profile-photo">Take photo</button><button class="text-link" type="button" id="remove-profile-photo">Remove photo</button></div><input id="profile-avatar-gallery" type="file" accept="image/*"><input id="profile-avatar-camera" type="file" accept="image/*" capture="user"></div></div><label class="eyebrow">Full name<input class="input" id="profile-name-input" autocomplete="name" maxlength="80" required></label><label class="eyebrow">Phone number (optional)<input class="input" id="profile-phone-input" type="tel" autocomplete="tel" maxlength="32"></label><label class="eyebrow">Family role<select class="select" id="profile-role-input" required><option value="">Choose a role</option><option value="mother">Mother</option><option value="father">Father</option><option value="guardian">Guardian</option><option value="son">Son</option><option value="daughter">Daughter</option><option value="child">Child</option><option value="sibling">Sibling</option><option value="grandparent">Grandparent</option><option value="spouse">Spouse / partner</option><option value="friend">Friend</option><option value="other">Other</option></select></label><label class="eyebrow">Birthday (optional; age is calculated and private)<input class="input" id="profile-birthday-input" type="date"></label>',
    confirm: 'Save profile',
    onConfirm: async (box, close) => {
      if (user?.id !== dialogUser.id) {
        window.toast('Your account changed. Reopen profile setup for the current account.');
        return;
      }
      const displayName = box.querySelector('#profile-name-input').value.trim();
      const phone = box.querySelector('#profile-phone-input').value.trim();
      const relationship = box.querySelector('#profile-role-input').value;
      const birthDate = box.querySelector('#profile-birthday-input').value || null;
      if (!displayName || !relationship) {
        window.toast('Enter your name and choose a family role.');
        return;
      }
      if (phone && phone.length < 7) {
        window.toast('Enter a complete phone number or leave it blank.');
        return;
      }
      if (birthDate && birthDate > todayValue) {
        window.toast('Birthday cannot be in the future.');
        return;
      }

      const activeUser = dialogUser;
      let avatarUrl = removeAvatar ? null : profile?.avatar_url || null;
      try {
        if (selectedAvatarBlob) avatarUrl = await uploadAvatar(activeUser.id, selectedAvatarBlob);
      } catch (error) {
        console.error('Profile photo could not be uploaded.', error);
        window.toast(error instanceof Error ? error.message : String(error));
        return;
      }
      if (user?.id !== activeUser.id) return;
      let savedProfile;
      try {
        const { data, error } = await supabase.from('user_profiles').upsert({
          user_id: activeUser.id,
          display_name: displayName,
          avatar_url: avatarUrl,
          phone: phone || null,
          relationship,
          birth_date: birthDate,
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id' })
          .select('user_id,display_name,avatar_url,phone,relationship,birth_date,family_code,share_location,notification_sound')
          .single();
        if (error) throw error;
        if (!data) throw new Error('Supabase saved the profile but returned no profile row.');
        savedProfile = data;
      } catch (error) {
        console.error('Supabase user_profiles update failed.', {
          table: 'user_profiles',
          userId: activeUser.id,
          avatarIncluded: Boolean(avatarUrl),
          error
        });
        const message = error instanceof Error ? error.message : String(error);
        window.toast(`Profile could not be saved: ${message}. Check that supabase/schema.sql has been applied.`);
        return;
      }
      if (user?.id !== activeUser.id) return;

      profile = savedProfile;
      if (selectedAvatarBlob) {
        const initialsToggle = document.getElementById('show-initials-toggle');
        if (initialsToggle?.checked) {
          initialsToggle.checked = false;
          initialsToggle.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      let avatarCleanupMessage = '';
      if (removeAvatar) {
        const { error: removeError } = await supabase.storage.from('family-avatars').remove([`${activeUser.id}/avatar.jpg`]);
        if (removeError) avatarCleanupMessage = `Profile saved, but the stored photo could not be deleted: ${removeError.message}`;
      }
      profilePromptUserId = null;
      renderProfile();
      renderFamilyMembers();
      renderFamilyLocations();
      renderFamilyMessages();
      close();
      if (getLocationTrackingPreference(activeUser.id)) startLocationTracking();
      await loadProfile({ promptOnMissing: false, preserveOnError: true });
      await loadFamilyData();
      await Promise.all([loadFamilyLocations(), loadFamilyMessages()]);
      syncNativeOverlayState();
      subscribeToFamilyUpdates();
      startFamilyRefresh(activeUser.id);
      window.toast(avatarCleanupMessage || 'Your private profile was saved.');
    }
  });

  const box = document.querySelector('#overlay-root .modal');
  box.querySelector('#profile-name-input').value = profile?.display_name
    || user.user_metadata?.full_name
    || user.user_metadata?.name
    || '';
  box.querySelector('#profile-phone-input').value = profile?.phone || '';
  box.querySelector('#profile-role-input').value = profile?.relationship || '';
  box.querySelector('#profile-birthday-input').value = profile?.birth_date || '';
  box.querySelector('#profile-birthday-input').max = todayValue;
  const preview = box.querySelector('#profile-avatar-dialog-preview');
  renderAvatar(preview, profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name, profile?.avatar_url);
  const gallery = box.querySelector('#profile-avatar-gallery');
  const camera = box.querySelector('#profile-avatar-camera');
  box.querySelector('#choose-profile-photo').addEventListener('click', () => gallery.click());
  box.querySelector('#take-profile-photo').addEventListener('click', () => camera.click());
  box.querySelector('#remove-profile-photo').hidden = !profile?.avatar_url;
  const onPhotoSelected = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      selectedAvatarBlob = await compressAvatar(file);
      removeAvatar = false;
      renderAvatar(preview, profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name, URL.createObjectURL(selectedAvatarBlob), { forcePhoto: true });
      box.querySelector('#remove-profile-photo').hidden = false;
    } catch (error) {
      window.toast(error instanceof Error ? error.message : String(error));
    } finally {
      event.target.value = '';
    }
  };
  gallery.addEventListener('change', event => void onPhotoSelected(event));
  camera.addEventListener('change', event => void onPhotoSelected(event));
  box.querySelector('#remove-profile-photo').addEventListener('click', () => {
    selectedAvatarBlob = null;
    removeAvatar = true;
    renderAvatar(preview, profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name, '');
    box.querySelector('#remove-profile-photo').hidden = true;
  });
}

async function loadProfile({ promptOnMissing = true, preserveOnError = false } = {}) {
  const activeUser = user;
  const { data, error } = await supabase.from('user_profiles')
    .select('user_id,display_name,avatar_url,phone,relationship,birth_date,family_code,share_location,notification_sound')
    .maybeSingle();
  if (user?.id !== activeUser?.id) return false;
  if (error) {
    if (!preserveOnError) profile = null;
    renderProfile();
    setStatus(`Signed in, but profile setup needs attention: ${error.message}`);
    window.toast('Run the updated supabase/schema.sql before setting up a profile.');
    return false;
  }

  profile = data;
  renderProfile();
  syncNativeOverlayState();
  if (profile) {
    profilePromptUserId = null;
    if (getLocationTrackingPreference(activeUser.id)) startLocationTracking();
  } else if (promptOnMissing && profilePromptUserId !== activeUser.id) {
    profilePromptUserId = activeUser.id;
    openProfileDialog({ required: true });
  }
  return true;
}

function renderFamilyMembers() {
  const list = document.getElementById('family-members');
  const homePreview = document.getElementById('home-family-preview');
  list.replaceChildren();
  homePreview.replaceChildren();
  const status = document.getElementById('family-members-status');
  if (!user || !profile) {
    status.textContent = 'Sign in and complete your profile to connect.';
    const empty = document.createElement('p');
    empty.className = 'eyebrow';
    empty.textContent = 'Sign in and connect with family using their FamGuard ID.';
    homePreview.append(empty);
    return;
  }
  status.textContent = familyMembers.length
    ? `${familyMembers.length} accepted family connection${familyMembers.length === 1 ? '' : 's'}.`
    : 'No accepted family connections yet.';
  if (!familyMembers.length) {
    const empty = document.createElement('p');
    empty.className = 'eyebrow';
    empty.textContent = 'Enter a family member’s ID above. They must accept your request before you are connected.';
    list.append(empty);
    const homeEmpty = document.createElement('p');
    homeEmpty.className = 'eyebrow';
    homeEmpty.textContent = 'No family connections yet. Add a member by ID in Fam-Dash.';
    homePreview.append(homeEmpty);
    return;
  }

  familyMembers.forEach(member => {
    const row = document.createElement('div');
    row.className = 'family-data-item';
    const rowAvatar = document.createElement('span');
    rowAvatar.className = 'avatar';
    renderAvatar(rowAvatar, member.display_name, member.avatar_url);
    const copy = document.createElement('div');
    copy.className = 'family-data-copy';
    const name = document.createElement('strong');
    name.textContent = member.display_name;
    const detail = document.createElement('small');
    detail.textContent = `${relationshipLabel(member.relationship)} · Location sharing ${member.sharing_location ? 'enabled' : 'off'}`;
    copy.append(name, detail);
    row.append(rowAvatar, copy);
    list.append(row);

    const preview = document.createElement('button');
    preview.className = 'contact';
    preview.type = 'button';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    renderAvatar(avatar, member.display_name, member.avatar_url);
    const previewCopy = document.createElement('span');
    const previewName = document.createElement('span');
    previewName.className = 'person-name';
    previewName.textContent = member.display_name;
    const previewRole = document.createElement('span');
    previewRole.className = 'person-status';
    previewRole.textContent = relationshipLabel(member.relationship);
    previewCopy.append(previewName, previewRole);
    preview.append(avatar, previewCopy);
    preview.addEventListener('click', () => document.querySelector('.main-nav [data-view="famdash"]')?.click());
    homePreview.append(preview);
  });
}

async function respondToFamilyRequest(requestId, accept) {
  const { error } = await supabase.rpc('respond_to_family_request', {
    p_request_id: requestId,
    p_accept: accept
  });
  if (error) {
    window.toast(`Family request could not be updated: ${error.message}`);
    return;
  }
  await Promise.all([loadFamilyData(), loadFamilyLocations()]);
  await loadFamilyMessages();
  window.toast(accept ? 'Family connection accepted.' : 'Family request declined.');
}

function renderFamilyRequests() {
  const list = document.getElementById('family-requests');
  list.replaceChildren();
  const status = document.getElementById('family-requests-status');
  if (!user || !profile) {
    status.textContent = 'Sign in and complete your profile to manage requests.';
    return;
  }
  status.textContent = familyRequests.length
    ? `${familyRequests.length} pending request${familyRequests.length === 1 ? '' : 's'}.`
    : 'Incoming requests need your approval.';
  if (!familyRequests.length) {
    const empty = document.createElement('p');
    empty.className = 'eyebrow';
    empty.textContent = 'No pending requests.';
    list.append(empty);
    return;
  }

  familyRequests.forEach(request => {
    const row = document.createElement('div');
    row.className = 'family-data-item';
    const copy = document.createElement('div');
    copy.className = 'family-data-copy';
    const name = document.createElement('strong');
    name.textContent = request.counterpart_name;
    const detail = document.createElement('small');
    detail.textContent = `${relationshipLabel(request.counterpart_role)} · ${request.direction === 'received' ? 'Wants to connect' : 'Waiting for their approval'}`;
    copy.append(name, detail);
    row.append(copy);
    if (request.direction === 'received') {
      const actions = document.createElement('div');
      actions.className = 'family-request-actions';
      const accept = document.createElement('button');
      accept.className = 'text-link';
      accept.type = 'button';
      accept.textContent = 'Accept';
      accept.addEventListener('click', () => void respondToFamilyRequest(request.request_id, true));
      const decline = document.createElement('button');
      decline.className = 'text-link';
      decline.type = 'button';
      decline.textContent = 'Decline';
      decline.addEventListener('click', () => void respondToFamilyRequest(request.request_id, false));
      actions.append(accept, decline);
      row.append(actions);
    }
    list.append(row);
  });
}

async function loadFamilyData() {
  if (!user || !profile) {
    familyMembers = [];
    familyRequests = [];
    renderFamilyMembers();
    renderFamilyRequests();
    renderFamilyMessages([]);
    return false;
  }

  const activeUser = user;
  const [membersResult, requestsResult] = await Promise.all([
    supabase.rpc('get_family_members'),
    supabase.rpc('get_family_requests')
  ]);
  if (user?.id !== activeUser.id) return false;
  const error = membersResult.error || requestsResult.error;
  if (error) {
    setStatus(`Family setup needs attention: ${error.message}`);
    window.toast('Family connections are unavailable. Apply the updated supabase/schema.sql.');
    return false;
  }
  familyMembers = membersResult.data || [];
  familyRequests = requestsResult.data || [];
  renderFamilyMembers();
  renderFamilyRequests();
  renderFamilyMessages();
  syncNativeOverlayState();
  return true;
}

function hideLocationMap() {
  mapRenderSequence += 1;
  document.getElementById('live-map-empty').hidden = false;
  if (familyMarkerLayer) familyMarkerLayer.clearLayers();
}

async function ensureLiveMap() {
  if (liveMap) return liveMap;
  if (!liveMapLoad) {
    liveMapLoad = Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
      .then(([leafletModule]) => {
        leaflet = leafletModule.default;
        liveMap = leaflet.map('live-map', { zoomControl: true, preferCanvas: true }).setView([0, 0], 2);
        liveMap.getContainer().addEventListener('error', event => {
          const image = event.target;
          if (!(image instanceof HTMLImageElement)
            || !image.closest('.family-map-pin')) return;
          if (image.dataset.signedFallback === 'active') {
            const marker = image.closest('.family-map-pin');
            image.remove();
            marker.textContent = marker.dataset.initials || 'FG';
            return;
          }
          if (image.dataset.signedFallback) return;
          image.dataset.signedFallback = 'pending';
          void getSignedAvatarUrl(image.src).then(signedUrl => {
            if (!image.isConnected) return;
            if (signedUrl && signedUrl !== image.src) {
              image.dataset.signedFallback = 'active';
              image.src = signedUrl;
            } else {
              const marker = image.closest('.family-map-pin');
              image.remove();
              if (marker) marker.textContent = marker.dataset.initials || 'FG';
            }
          });
        }, true);
        leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }).addTo(liveMap);
        familyMarkerLayer = leaflet.layerGroup().addTo(liveMap);
        return liveMap;
      })
      .catch(error => {
        liveMapLoad = null;
        throw error;
      });
  }
  return liveMapLoad;
}

function addFamilyLocationMarker(member, location) {
  const markerElement = document.createElement('span');
  markerElement.className = `family-map-pin${member.user_id === user?.id ? ' is-self' : ''}`;
  markerElement.dataset.initials = initialsFor(member.display_name);
  renderAvatar(markerElement, member.display_name, member.avatar_url);
  const marker = leaflet.marker([Number(location.latitude), Number(location.longitude)], {
    title: member.display_name,
    icon: leaflet.divIcon({
      className: 'family-map-pin-icon',
      html: markerElement.outerHTML,
      iconSize: [48, 48],
      iconAnchor: [24, 24]
    })
  }).addTo(familyMarkerLayer);
  const popup = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = member.display_name;
  const updated = document.createElement('small');
  updated.textContent = `Updated ${new Date(location.updated_at).toLocaleTimeString()}`;
  popup.append(name, document.createElement('br'), updated);
  marker.bindPopup(popup);
}

async function updateFamilyLocationMap(activeLocations) {
  const mapVersion = ++mapRenderSequence;
  const activeUserId = user?.id;
  const map = await ensureLiveMap();
  if (mapVersion !== mapRenderSequence || user?.id !== activeUserId) return;
  document.getElementById('live-map-empty').hidden = true;
  familyMarkerLayer.clearLayers();
  activeLocations.forEach(({ member, location }) => addFamilyLocationMarker(member, location));
  const points = activeLocations.map(({ location }) => [Number(location.latitude), Number(location.longitude)]);
  if (points.length === 1) map.setView(points[0], 15, { animate: true, duration: 0.45 });
  else map.fitBounds(leaflet.latLngBounds(points), { padding: [40, 40], maxZoom: 15, animate: true, duration: 0.45 });
  requestAnimationFrame(() => map.invalidateSize({ pan: false }));
}

async function showLocationOnMap(location, name) {
  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  const mapVersion = ++mapRenderSequence;
  const activeUserId = user?.id;
  const member = familyMembers.find(item => item.member_id === location.user_id);
  const person = {
    user_id: location.user_id,
    display_name: name,
    avatar_url: location.user_id === user?.id ? profile?.avatar_url : member?.avatar_url
  };
  const map = await ensureLiveMap();
  if (mapVersion !== mapRenderSequence || user?.id !== activeUserId) return;
  document.getElementById('live-map-empty').hidden = true;
  familyMarkerLayer.clearLayers();
  addFamilyLocationMarker(person, { ...location, updated_at: location.updated_at || new Date().toISOString() });
  map.setView([latitude, longitude], 16, { animate: true, duration: 0.45 });
  requestAnimationFrame(() => map.invalidateSize({ pan: false }));
}

function renderFamilyLocations() {
  const list = document.getElementById('live-family-locations');
  list.replaceChildren();
  const status = document.getElementById('live-family-status');
  if (!user || !profile) {
    status.textContent = 'Sign in and complete your profile to see locations.';
    hideLocationMap();
    return;
  }
  status.textContent = familyMembers.length
    ? 'Only current locations shared by accepted family members are available.'
    : 'No accepted family connections yet. Your own location appears here when tracking is on.';

  const entries = [{
    user_id: user.id,
    display_name: profile.display_name,
    relationship: profile.relationship,
    sharing_location: profile.share_location,
    avatar_url: profile.avatar_url
  }, ...familyMembers.map(member => ({ ...member, user_id: member.member_id }))];
  const activeLocations = [];
  entries.forEach(member => {
    const location = sharedLocations.find(row => row.user_id === member.user_id);
    const row = document.createElement('div');
    row.className = 'family-data-item';
    const copy = document.createElement('div');
    copy.className = 'family-data-copy';
    const name = document.createElement('strong');
    name.textContent = member.user_id === user.id ? `${member.display_name} (you)` : member.display_name;
    const detail = document.createElement('small');
    detail.textContent = location
      ? `Updated ${new Date(location.updated_at).toLocaleTimeString()}`
      : member.user_id === user.id && locationWatchId !== null
        ? 'Waiting for a location fix'
        : member.sharing_location
          ? 'Sharing enabled; waiting for a fresh location'
          : 'Location sharing is off';
    copy.append(name, detail);
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    renderAvatar(avatar, member.display_name, member.avatar_url);
    row.append(avatar, copy);
    list.append(row);
    if (location) activeLocations.push({ member, location });
  });

  if (!activeLocations.length) {
    hideLocationMap();
    return;
  }

  void updateFamilyLocationMap(activeLocations).catch(error => {
    const message = error instanceof Error ? error.message : String(error);
    locationUpdateStatus.textContent = `The map could not be loaded: ${message}`;
    window.toast(`The family location map could not be loaded: ${message}`);
  });
}

async function loadFamilyLocations({ silent = false } = {}) {
  if (!user || !profile) {
    sharedLocations = [];
    renderFamilyLocations();
    return false;
  }

  const activeUser = user;
  const { data, error } = await supabase.from('locations')
    .select('user_id,latitude,longitude,updated_at')
    .order('updated_at', { ascending: false });
  if (user?.id !== activeUser.id) return false;
  if (error) {
    if (!silent) {
      setStatus(`Locations could not be loaded: ${error.message}`);
      window.toast('Location sharing is unavailable. Apply the updated supabase/schema.sql.');
    }
    return false;
  }

  const freshnessLimit = Date.now() - 120000;
  sharedLocations = (data || []).filter(row => Date.parse(row.updated_at) >= freshnessLimit);
  renderFamilyLocations();
  syncNativeOverlayState();
  return true;
}

function renderFamilyMessages(rows = familyMessages, statusMessage) {
  const list = document.getElementById('family-message-list');
  const status = document.getElementById('family-chat-status');
  const count = document.getElementById('family-chat-count');
  const input = document.getElementById('family-message-input');
  const send = document.querySelector('#family-message-form button[type="submit"]');
  const ready = Boolean(user && profile && familyMembers.length);
  input.disabled = !ready;
  send.disabled = !ready;
  count.textContent = `${familyMembers.length} member${familyMembers.length === 1 ? '' : 's'}`;
  status.textContent = statusMessage || (!user || !profile
    ? 'Sign in and complete your profile to start chatting.'
    : !familyMembers.length
      ? 'Connect with accepted family members to start chatting.'
      : 'Messages are shared with your accepted family connections.');
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'family-chat-empty';
    empty.textContent = ready ? 'No messages yet. Send the first one to your family.' : 'Your accepted family messages will appear here.';
    list.append(empty);
    return;
  }

  rows.forEach(message => {
    const isOwn = message.sender_id === user?.id;
    const sender = isOwn
      ? profile
      : familyMembers.find(member => member.member_id === message.sender_id);
    const senderName = sender?.display_name || 'Family member';
    const row = document.createElement('article');
    row.className = `family-message${isOwn ? ' sent' : ''}`;
    const avatar = document.createElement('span');
    avatar.className = 'family-chat-avatar';
    renderAvatar(avatar, senderName, sender?.avatar_url);
    const body = document.createElement('div');
    body.className = 'family-message-body';
    const name = document.createElement('span');
    name.className = 'family-message-name';
    name.textContent = isOwn ? 'You' : senderName;
    const bubble = document.createElement('div');
    bubble.className = 'family-message-bubble';
    bubble.textContent = message.content;
    const time = document.createElement('time');
    time.dateTime = message.created_at;
    time.textContent = new Date(message.created_at).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
    body.append(name, bubble, time);
    row.append(avatar, body);
    list.append(row);
  });
  list.scrollTop = list.scrollHeight;
}

async function loadFamilyMessages({ silent = false } = {}) {
  if (!user || !profile || !supabase) {
    familyMessages = [];
    renderFamilyMessages([]);
    return false;
  }
  const activeUserId = user.id;
  const { data, error } = await supabase.from('family_messages')
    .select('id,sender_id,content,created_at')
    .order('created_at', { ascending: false })
    .limit(200);
  if (user?.id !== activeUserId) return false;
  if (error) {
    renderFamilyMessages([], `Chat could not be loaded: ${error.message}`);
    if (!silent) window.toast('Family chat is unavailable. Apply the updated supabase/schema.sql.');
    return false;
  }
  familyMessages = (data || []).reverse();
  renderFamilyMessages();
  return true;
}

async function sendFamilyMessage(event) {
  event.preventDefault();
  const input = document.getElementById('family-message-input');
  const content = input.value.trim();
  if (!content) return;
  if (!user || !profile || !familyMembers.length || !supabase) {
    window.toast('Connect with accepted family members before sending a message.');
    return;
  }
  const senderId = user.id;
  const sendButton = document.querySelector('#family-message-form button[type="submit"]');
  sendButton.disabled = true;
  const { error } = await supabase.from('family_messages').insert({
    sender_id: senderId,
    content
  });
  if (error) {
    sendButton.disabled = false;
    window.toast(`Message could not be sent: ${error.message}`);
    return;
  }
  if (user?.id !== senderId) return;
  input.value = '';
  await loadFamilyMessages({ silent: true });
  sendButton.disabled = false;
  input.focus();
}

async function updateLocationSharing() {
  if (!user || !profile) {
    shareLocationToggle.checked = false;
    window.toast('Complete your profile before changing location sharing.');
    return;
  }
  const activeUser = user;
  const wasSharing = profile.share_location;
  shareLocationToggle.disabled = true;
  const { error } = await supabase.from('user_profiles')
    .update({ share_location: shareLocationToggle.checked, updated_at: new Date().toISOString() })
    .eq('user_id', activeUser.id);
  if (error) {
    shareLocationToggle.checked = wasSharing;
    shareLocationToggle.disabled = false;
    window.toast(`Location sharing could not be changed: ${error.message}`);
    return;
  }
  profile = { ...profile, share_location: shareLocationToggle.checked };
  shareLocationToggle.disabled = false;
  updateLocationUi(locationWatchId !== null, locationUpdateStatus.textContent);
  await Promise.all([loadFamilyData(), loadFamilyLocations()]);
  window.toast(profile.share_location
    ? 'Your current location is visible to accepted family only while tracking is active.'
    : 'Family location sharing is off.');
}

async function submitFamilyCode(event) {
  event.preventDefault();
  if (!user || !profile) {
    window.toast('Sign in and complete your profile before connecting with family.');
    return;
  }
  const input = document.getElementById('family-code-entry');
  const code = input.value.trim().replace(/\s/g, '').toUpperCase();
  if (code.length !== 16) {
    window.toast('Enter the complete 16-character FamGuard ID.');
    return;
  }

  const { data, error } = await supabase.rpc('lookup_family_code', { p_family_code: code });
  if (error) {
    window.toast(`FamGuard ID lookup failed: ${error.message}`);
    return;
  }
  if (!data?.length) {
    window.toast('No FamGuard ID matched. Check the code with its owner.');
    return;
  }

  const member = data[0];
  const requesterId = user.id;
  window.modal({
    title: 'Send a family request?',
    description: 'They must accept before you are connected. Contact details and birthdays stay private.',
    content: '<p class="eyebrow" id="family-request-preview"></p>',
    confirm: 'Send request',
    onConfirm: async (_, close) => {
      if (user?.id !== requesterId) {
        window.toast('Your account changed. Start the family request again.');
        return;
      }
      const { error: requestError } = await supabase.rpc('request_family_connection', { p_family_code: code });
      if (requestError) {
        window.toast(`Family request could not be sent: ${requestError.message}`);
        return;
      }
      close();
      input.value = '';
      await loadFamilyData();
      window.toast('Request sent. You will connect after they accept.');
    }
  });
  document.getElementById('family-request-preview').textContent =
    `Send a request to ${member.display_name} (${relationshipLabel(member.relationship)})?`;
}

async function copyFamilyCode() {
  if (!profile?.family_code) return;
  try {
    await navigator.clipboard.writeText(profile.family_code);
    window.toast('FamGuard ID copied.');
  } catch {
    window.toast('Could not copy the ID. Select and copy it manually.');
  }
}

function subscribeToFamilyUpdates() {
  if (familyChannel) supabase.removeChannel(familyChannel);
  if (!user) return;
  familyChannel = supabase.channel(`famguard-family-${user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_requests' }, () => {
      void loadFamilyData();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_connections' }, () => {
      void Promise.all([loadFamilyData(), loadFamilyLocations({ silent: true }), loadFamilyMessages({ silent: true })]);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, () => {
      void loadFamilyLocations({ silent: true });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_messages' }, () => {
      void loadFamilyMessages({ silent: true });
    })
    .subscribe();
}

function startFamilyRefresh(activeUserId) {
  if (familyRefreshTimer) clearInterval(familyRefreshTimer);
  familyRefreshTimer = setInterval(() => {
    if (user?.id !== activeUserId || document.visibilityState !== 'visible') return;
    void loadFamilyData();
    void loadFamilyLocations({ silent: true });
  }, 15000);
}

function renderAccount() {
  if (!supabase) {
    setStatus('Demo mode. Add your Supabase project URL and public key to .env.local.');
    accountButton.textContent = 'Connect Supabase';
    signOutButton.hidden = true;
    return;
  }

  if (user) {
    setStatus(`Connected as ${user.email}`);
    accountButton.textContent = 'Switch account';
    signOutButton.hidden = false;
    return;
  }

  setStatus('Supabase is configured. Sign in or create an account to sync your data.');
  accountButton.textContent = 'Sign in or create account';
  signOutButton.hidden = true;
}

function openAccountDialog() {
  if (!supabase) {
    window.modal({
      title: 'Connect Supabase',
      description: 'Add your project URL and publishable key locally, then add the same values to Vercel.',
      content: '<p class="eyebrow">Copy .env.example to .env.local and fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. Never add a service-role or secret key to this app.</p>',
      confirm: 'Got it'
    });
    return;
  }

  let creatingAccount = false;
  window.modal({
    title: 'Sign in to FamGuard',
    description: 'Continue with Google or use an email and password.',
    content: '<button class="btn-secondary" id="google-sign-in" type="button">Continue with Google</button><label class="eyebrow">Email<input class="input" id="auth-email" type="email" autocomplete="email" required></label><label class="eyebrow">Password<input class="input" id="auth-password" type="password" autocomplete="current-password" minlength="8" required></label><button class="text-link" id="auth-mode-toggle" type="button">Create an account instead</button>',
    confirm: 'Sign in',
    onConfirm: async (box, close) => {
      const email = box.querySelector('#auth-email').value.trim();
      const password = box.querySelector('#auth-password').value;
      if (!email || password.length < 8) {
        window.toast('Enter a valid email and a password with at least 8 characters.');
        return;
      }

      const result = creatingAccount
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });

      if (result.error) {
        window.toast(result.error.message);
        return;
      }

      close();
      if (creatingAccount && !result.data.session) {
        window.toast('Check your email to confirm your new account.');
      } else {
        window.toast(creatingAccount ? 'Account created.' : 'Signed in.');
      }
    }
  });

  document.getElementById('google-sign-in').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const native = Capacitor.isNativePlatform();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: native ? 'com.famguard.app://callback' : window.location.origin,
          scopes: 'https://www.googleapis.com/auth/calendar.events',
          queryParams: { access_type: 'offline', prompt: 'consent' },
          ...(native ? { skipBrowserRedirect: true } : {})
        }
      });
      if (error) {
        button.disabled = false;
        window.toast(`Google sign-in failed: ${error.message}`);
      } else if (native && data.url) {
        await Browser.open({ url: data.url });
      }
    } catch (error) {
      button.disabled = false;
      window.toast(`Google sign-in failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  document.getElementById('auth-mode-toggle').addEventListener('click', event => {
    creatingAccount = !creatingAccount;
    const box = event.currentTarget.closest('.modal');
    box.querySelector('h2').textContent = creatingAccount ? 'Create your account' : 'Sign in to FamGuard';
    box.querySelector('#auth-mode-toggle').textContent = creatingAccount ? 'Already have an account? Sign in' : 'Create an account instead';
    box.querySelector('.confirm').textContent = creatingAccount ? 'Create account' : 'Sign in';
  });
}

function syncTasks() {
  if (!user || window.famguardHydrating) return;

  const rows = window.famguardTasks.map(task => ({
    id: task.id,
    user_id: user.id,
    title: task.text,
    is_complete: task.done,
    scheduled_for: task.scheduledFor || null
  }));
  const currentIds = new Set(rows.map(row => row.id));

  taskQueue = taskQueue.then(async () => {
    if (rows.length) {
      const { error } = await supabase.from('tasks').upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }

    const removedIds = [...taskIds].filter(id => !currentIds.has(id));
    if (removedIds.length) {
      const { error } = await supabase.from('tasks').delete().in('id', removedIds).eq('user_id', user.id);
      if (error) throw error;
    }

    taskIds.clear();
    currentIds.forEach(id => taskIds.add(id));
  }).catch(error => window.toast(`Task sync failed: ${error.message}`));
  void taskQueue.then(syncNativeOverlayState);
}

async function loadTasks() {
  const { data, error } = await supabase.from('tasks').select('id,title,is_complete,scheduled_for').order('created_at');
  if (error) {
    setStatus(`Signed in, but database setup needs attention: ${error.message}`);
    return;
  }

  window.famguardHydrating = true;
  window.famguardTasks.splice(0, window.famguardTasks.length, ...data.map(row => ({
    id: row.id,
    text: row.title,
    done: row.is_complete,
    scheduledFor: row.scheduled_for
  })));
  taskIds.clear();
  data.forEach(row => taskIds.add(row.id));
  window.famguardRenderTasks();
  window.famguardHydrating = false;
  syncNativeOverlayState();
}

function syncCalendarEvents() {
  if (!user || window.famguardHydrating) return;

  const activeUser = user;
  const rows = window.famguardCalendarEvents.map(event => ({
    id: event.id,
    user_id: activeUser.id,
    title: event.title,
    event_date: event.date,
    event_type: event.type,
    is_recurring: event.recurring,
    person_name: event.personName || null,
    event_time: event.time || null,
    event_end_time: event.endTime || null,
    event_description: event.description || null,
    event_location: event.location || null
  }));
  const currentIds = new Set(rows.map(row => row.id));

  calendarQueue = calendarQueue.then(async () => {
    if (user?.id !== activeUser.id) return;
    if (rows.length) {
      const { error } = await supabase.from('family_events').upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }

    const removedIds = [...calendarEventIds].filter(id => !currentIds.has(id));
    if (removedIds.length) {
      const { error } = await supabase.from('family_events').delete().in('id', removedIds).eq('user_id', activeUser.id);
      if (error) throw error;
    }

    calendarEventIds.clear();
    currentIds.forEach(id => calendarEventIds.add(id));
  }).catch(error => {
    setStatus(`Calendar sync failed: ${error.message}`);
    window.toast(`Calendar sync failed: ${error.message}`);
  });
  void calendarQueue.then(syncNativeOverlayState);
}

async function loadCalendarEvents() {
  const activeUser = user;
  const { data, error } = await supabase
    .from('family_events')
    .select('id,title,event_date,event_type,is_recurring,person_name,event_time,event_end_time,event_description,event_location')
    .order('event_date');
  if (user?.id !== activeUser?.id) return;
  if (error) {
    setStatus(`Signed in, but calendar setup needs attention: ${error.message}`);
    window.toast(`Calendar could not load: ${error.message}. Run the updated supabase/schema.sql.`);
    return;
  }

  calendarEventIds.clear();
  const merged = new Map();
  data.forEach(row => {
    calendarEventIds.add(row.id);
    merged.set(row.id, {
      id: row.id,
      title: row.title,
      date: row.event_date,
      type: row.event_type,
      recurring: row.is_recurring,
      personName: row.person_name || '',
      time: row.event_time?.slice(0, 5) || '',
      endTime: row.event_end_time?.slice(0, 5) || '',
      description: row.event_description || '',
      location: row.event_location || ''
    });
  });
  window.famguardCalendarEvents.forEach(event => merged.set(event.id, event));
  window.famguardSetCalendarEvents([...merged.values()]);
  syncNativeOverlayState();
}

function renderPosts(rows) {
  const list = document.getElementById('post-list');
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'eyebrow';
    empty.textContent = 'No community posts yet. Start the conversation.';
    list.append(empty);
    return;
  }

  rows.forEach(post => {
    const card = document.createElement('article');
    card.className = 'card post';
    card.innerHTML = '<div class="post-head"><span class="avatar self"></span><span class="post-author"><strong></strong><small></small></span><span class="post-tag"></span></div><p class="post-content"></p>';
    card.querySelector('.avatar').textContent = (post.author_name || 'Family').slice(0, 2).toUpperCase();
    card.querySelector('.post-author strong').textContent = post.author_name || 'FamGuard member';
    card.querySelector('.post-author small').textContent = new Date(post.created_at).toLocaleString();
    card.querySelector('.post-tag').textContent = post.topic;
    card.querySelector('.post-content').textContent = post.content;
    list.append(card);
  });
}

async function loadPosts() {
  const { data, error } = await supabase.from('community_posts').select('id,user_id,author_name,topic,content,created_at').order('created_at', { ascending: false });
  if (error) {
    setStatus(`Signed in, but database setup needs attention: ${error.message}`);
    return;
  }
  communityPosts = data || [];
  renderPosts(data);
  syncNativeOverlayState();
}

function alertSenderName(alert) {
  return familyMembers.find(member => member.member_id === alert.user_id)?.display_name || 'A family member';
}

function renderSosBanner() {
  const banner = document.getElementById('sos-alert-banner');
  if (!incomingSosAlerts.size) {
    banner.hidden = true;
    banner.replaceChildren();
    activeSosBannerId = null;
    stopNotificationSound();
    return;
  }
  if (!incomingSosAlerts.has(activeSosBannerId)) {
    const alertIds = [...incomingSosAlerts.keys()];
    activeSosBannerId = alertIds[alertIds.length - 1];
  }

  const alert = incomingSosAlerts.get(activeSosBannerId);
  const sender = alertSenderName(alert);
  const detail = `${Number(alert.latitude).toFixed(5)}, ${Number(alert.longitude).toFixed(5)}`;
  banner.replaceChildren();
  const heading = document.createElement('strong');
  heading.className = 'sos-banner-heading';
  heading.textContent = `FAMILY SOS · ${sender}`;
  const reason = document.createElement('p');
  reason.className = 'sos-banner-reason';
  reason.textContent = alert.situation_reason;
  const location = document.createElement('p');
  location.className = 'sos-banner-location';
  location.textContent = `GPS: ${detail}`;
  const actions = document.createElement('div');
  actions.className = 'sos-banner-actions';
  const viewButton = document.createElement('button');
  viewButton.type = 'button';
  viewButton.className = 'btn-secondary';
  viewButton.textContent = 'View on Map';
  viewButton.addEventListener('click', () => viewSosOnMap(alert));
  const acknowledgeButton = document.createElement('button');
  acknowledgeButton.type = 'button';
  acknowledgeButton.className = 'btn-danger';
  acknowledgeButton.textContent = 'Acknowledge / Dismiss';
  acknowledgeButton.addEventListener('click', () => void acknowledgeSosAlert(alert.id));
  actions.append(viewButton, acknowledgeButton);
  banner.append(heading, reason, location, actions);
  banner.hidden = false;
}

async function showNativeSosNotification(alert) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (!registration) return;
    const sender = alertSenderName(alert);
    await registration.showNotification(`Family SOS · ${sender}`, {
      body: `${alert.situation_reason} · GPS ${Number(alert.latitude).toFixed(5)}, ${Number(alert.longitude).toFixed(5)}`,
      icon: '/famguard-icon.png',
      badge: '/famguard-icon.png',
      tag: 'famguard-sos',
      renotify: true,
      requireInteraction: true,
      actions: [
        { action: 'view-map', title: 'View on Map' },
        { action: 'acknowledge', title: 'Acknowledge' }
      ],
      data: { alertId: alert.id }
    });
  } catch (error) {
    window.toast(`Could not show the SOS notification: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function showIncomingSosAlert(alert, { notify = true, vibrate = true } = {}) {
  if (!user || alert.user_id === user.id || alert.kind !== 'sos' || alert.status !== 'active') return;
  if (alert.target_user_id && alert.target_user_id !== user.id) return;
  if (!Number.isFinite(Number(alert.latitude)) || !Number.isFinite(Number(alert.longitude))) return;
  if (incomingSosAlerts.has(alert.id)) return;

  incomingSosAlerts.set(alert.id, alert);
  activeSosBannerId = alert.id;
  renderSosBanner();
  if (vibrate && typeof navigator.vibrate === 'function') {
    navigator.vibrate([500, 200, 500, 200, 800]);
  }
  void playNotificationSound(getSelectedSosSound(), getCustomSoundDataUrl(), { loop: true })
    .catch(error => window.toast(`SOS alarm could not play: ${error instanceof Error ? error.message : String(error)}`));
  if (notify) void showNativeSosNotification(alert);
}

function viewSosOnMap(alert) {
  document.querySelector('.main-nav [data-view="location"]')?.click();
  const senderName = alertSenderName(alert);
  void showLocationOnMap({
    user_id: alert.user_id,
    latitude: alert.latitude,
    longitude: alert.longitude
  }, senderName).catch(error => {
    window.toast(`The SOS location could not be shown on the map: ${error instanceof Error ? error.message : String(error)}`);
  });
}

async function acknowledgeSosAlert(alertId) {
  if (!user || !supabase) {
    window.toast('Sign in to acknowledge this SOS alert.');
    return;
  }
  try {
    const { error } = await supabase.rpc('acknowledge_family_alert', { p_alert_id: alertId });
    if (error) {
      window.toast(`SOS alert could not be acknowledged: ${error.message}`);
      return;
    }
  } catch (error) {
    window.toast(`SOS alert could not be acknowledged: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  incomingSosAlerts.delete(alertId);
  renderSosBanner();
  window.toast('SOS acknowledged.');
}

async function handleSosNotificationAction(alertId, action) {
  if (!alertId) return;
  if (!user) {
    const url = new URL(window.location.href);
    url.searchParams.set('sosAlert', alertId);
    url.searchParams.set('sosAction', action);
    history.replaceState(null, '', url);
    return;
  }
  if (!supabase) return;
  const { data, error } = await supabase.from('family_alerts')
    .select('id,user_id,target_user_id,kind,situation_reason,latitude,longitude,status,created_at')
    .eq('id', alertId)
    .maybeSingle();
  if (error) {
    window.toast(`SOS alert could not be opened: ${error.message}`);
    return;
  }
  if (!data) {
    window.toast('This SOS alert is no longer available to your account.');
    return;
  }
  if (action === 'acknowledge') {
    await acknowledgeSosAlert(alertId);
    return;
  }
  showIncomingSosAlert(data, { notify: false, vibrate: false });
  viewSosOnMap(data);
}

function handleSosDeepLink() {
  const params = new URLSearchParams(window.location.search);
  const alertId = params.get('alertId') || params.get('sosAlert');
  if (!user || !alertId) return;
  const action = params.get('sosAction') || 'view-map';
  history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  void handleSosNotificationAction(alertId, action);
}

async function loadActiveSosAlerts() {
  if (!user || !supabase) return;
  const { data, error } = await supabase.from('family_alerts')
    .select('id,user_id,target_user_id,kind,situation_reason,latitude,longitude,status,created_at')
    .eq('kind', 'sos')
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (error) {
    window.toast(`Active family alerts could not be loaded: ${error.message}`);
    return;
  }
  data.forEach(alert => showIncomingSosAlert(alert, { notify: false, vibrate: false }));
}

function subscribeToAlerts() {
  if (alertChannel) supabase.removeChannel(alertChannel);
  if (!user) return;
  alertChannel = supabase.channel(`famguard-alerts-${user.id}`)
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'family_alerts'
    }, payload => showIncomingSosAlert(payload.new))
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'family_alerts'
    }, payload => {
      if (payload.new.status !== 'active') {
        incomingSosAlerts.delete(payload.new.id);
        renderSosBanner();
      }
    })
    .subscribe(status => {
      if (status === 'SUBSCRIBED') void loadActiveSosAlerts();
    });
}

async function loadSession(session) {
  const loadSequence = ++sessionLoadSequence;
  const nextUser = session?.user || null;
  if (user?.id !== nextUser?.id) {
    registeredPushUserId = null;
    if (user?.id) {
      try {
        await unregisterPushSubscription(user.id);
      } catch (error) {
        window.toast(`Background push subscription cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (familyRefreshTimer) clearInterval(familyRefreshTimer);
    familyRefreshTimer = null;
    if (familyChannel) supabase.removeChannel(familyChannel);
    familyChannel = null;
    profile = null;
    familyMembers = [];
    familyRequests = [];
    sharedLocations = [];
    familyMessages = [];
    profilePromptUserId = null;
    incomingSosAlerts.clear();
    activeSosBannerId = null;
    stopNotificationSound();
    renderSosBanner();
    hideLocationMap();
    if (locationWatchId !== null) await stopLocationTracking({ removeSaved: false });
    taskIds.clear();
    calendarEventIds.clear();
  }
  window.famguardSetCalendarOwner(nextUser?.id || null);
  currentSession = session || null;
  user = nextUser;
  window.famguardUser = user;
  renderAccount();
  renderProfile();
  updateNotificationPermissionStatus();
  if (!user) {
    if (alertChannel) supabase.removeChannel(alertChannel);
    alertChannel = null;
    if (familyChannel) supabase.removeChannel(familyChannel);
    window.famguardHydrating = true;
    let savedTasks = [];
    try { savedTasks = JSON.parse(localStorage.getItem('famguard-tasks')) || []; } catch {}
    window.famguardTasks.splice(0, window.famguardTasks.length, ...savedTasks);
    taskIds.clear();
    window.famguardRenderTasks();
    window.famguardHydrating = false;
    renderFamilyMembers();
    renderFamilyRequests();
    renderFamilyLocations();
    renderFamilyMessages([]);
    syncNativeOverlayState();
    return;
  }
  if ('Notification' in window && Notification.permission === 'granted' && registeredPushUserId !== user.id) {
    const registrationUserId = user.id;
    void registerPushSubscription(registrationUserId).then(() => {
      if (user?.id === registrationUserId) {
        registeredPushUserId = registrationUserId;
        updateNotificationPermissionStatus();
      }
    }).catch(error => {
      window.toast(`Background push could not be refreshed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  await loadProfile();
  if (loadSequence !== sessionLoadSequence) return;
  await loadTasks();
  if (loadSequence !== sessionLoadSequence) return;
  await loadCalendarEvents();
  if (loadSequence !== sessionLoadSequence) return;
  await loadPosts();
  if (loadSequence !== sessionLoadSequence) return;
  if (profile) {
    await loadFamilyData();
    if (loadSequence !== sessionLoadSequence) return;
    await loadFamilyLocations();
    if (loadSequence !== sessionLoadSequence) return;
    await loadFamilyMessages();
    if (loadSequence !== sessionLoadSequence) return;
    subscribeToFamilyUpdates();
    startFamilyRefresh(user.id);
  } else {
    renderFamilyMembers();
    renderFamilyRequests();
    renderFamilyLocations();
    renderFamilyMessages([]);
  }
  subscribeToAlerts();
  handleSosDeepLink();
  syncNativeOverlayState();
}

function submitCommunityPost() {
  window.modal({
    title: 'Write a post',
    description: 'Share a question, a life update, or a small win.',
    content: '<label class="eyebrow">Topic<select class="select" id="post-topic"><option>Asks moms</option><option>Little wins</option><option>Family life</option></select></label><label class="eyebrow">Your post<textarea class="textarea" id="post-text" maxlength="500" placeholder="What is on your mind?"></textarea></label>',
    confirm: 'Share post',
    onConfirm: async (box, close) => {
      const content = box.querySelector('#post-text').value.trim();
      if (!content) {
        window.toast('Write a little something before sharing.');
        return;
      }

      const { error } = await supabase.from('community_posts').insert({
        user_id: user.id,
        author_name: user.user_metadata?.full_name || user.email,
        topic: box.querySelector('#post-topic').value,
        content
      });
      if (error) {
        window.toast(`Post could not be saved: ${error.message}`);
        return;
      }

      close();
      await loadPosts();
      window.toast('Your post has been shared with signed-in FamGuard users.');
    }
  });
}

function getSosPosition() {
  if (!window.isSecureContext || !navigator.geolocation) {
    return Promise.reject(new Error('GPS requires browser location access on a secure HTTPS page.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, error => reject(new Error(error.message)), {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 5000
    });
  });
}

function sendSos() {
  if (!user || !profile || !supabase) {
    window.modal({
      title: 'Sign in to send an SOS',
      description: 'Family SOS alerts require a signed-in account and a completed FamGuard profile.',
      confirm: 'Sign in',
      onConfirm: (_, close) => {
        close();
        openAccountDialog();
      }
    });
    return;
  }
  if (!familyMembers.length) {
    window.toast('Connect at least one accepted family member before sending an SOS.');
    return;
  }

  const senderId = user.id;
  let gpsFix = null;
  let reviewed = false;
  window.modal({
    title: 'Family SOS',
    description: 'Choose who should receive this alert, describe what is happening, and confirm before sending.',
    danger: true,
    confirm: 'Review SOS',
    content: '<p class="sos-sender">Sending as <strong id="sos-sender-name"></strong></p><label class="eyebrow" for="sos-recipient">Send to<select class="select" id="sos-recipient"><option value="">All Connected Family</option></select></label><div class="sos-reasons" role="group" aria-label="Quick situation reasons"><button class="sos-reason-chip" type="button" data-reason="Medical Emergency">Medical Emergency</button><button class="sos-reason-chip" type="button" data-reason="Feeling Unsafe">Feeling Unsafe</button><button class="sos-reason-chip" type="button" data-reason="Car / Travel Trouble">Car / Travel Trouble</button><button class="sos-reason-chip" type="button" data-reason="Need Pickup Now">Need Pickup Now</button></div><label class="eyebrow" for="sos-situation">Situation<input class="input" id="sos-situation" maxlength="300" placeholder="Describe what help you need" required></label><div class="sos-location-panel"><p id="sos-location-status" role="status">Getting your current GPS location…</p><button class="btn-secondary" id="refresh-sos-location" type="button">Refresh GPS location</button></div><p class="eyebrow" id="sos-review-summary" hidden></p>',
    onConfirm: async (box, close) => {
      if (user?.id !== senderId) {
        window.toast('Your account changed. Start the SOS flow again.');
        return;
      }
      const reason = box.querySelector('#sos-situation').value.trim();
      const targetId = box.querySelector('#sos-recipient').value || null;
      if (!reason) {
        window.toast('Describe the emergency before continuing.');
        return;
      }
      if (reason.length > 300) {
        window.toast('Keep the situation description under 300 characters.');
        return;
      }
      if (targetId && !familyMembers.some(member => member.member_id === targetId)) {
        window.toast('Choose an accepted family connection as the recipient.');
        return;
      }
      if (!gpsFix) {
        window.toast('Wait for a GPS location or refresh the location before continuing.');
        return;
      }
      if (Date.now() - gpsFix.timestamp > 120000) {
        gpsFix = null;
        reviewed = false;
        box.querySelector('#sos-review-summary').hidden = true;
        box.querySelector('.confirm').textContent = 'Review SOS';
        box.querySelectorAll('#sos-recipient,#sos-situation,.sos-reason-chip,#refresh-sos-location').forEach(element => { element.disabled = false; });
        window.toast('Your GPS fix is no longer current. Refresh it before sending.');
        void refreshLocation();
        return;
      }

      const recipientName = targetId
        ? familyMembers.find(member => member.member_id === targetId)?.display_name || 'selected family member'
        : 'all connected family';
      const summary = box.querySelector('#sos-review-summary');
      const confirmButton = box.querySelector('.confirm');
      if (!reviewed) {
        summary.textContent = `Send to ${recipientName}: “${reason}” · GPS ${gpsFix.latitude.toFixed(5)}, ${gpsFix.longitude.toFixed(5)}.`;
        summary.hidden = false;
        box.querySelectorAll('#sos-recipient,#sos-situation,.sos-reason-chip,#refresh-sos-location').forEach(element => { element.disabled = true; });
        reviewed = true;
        confirmButton.textContent = 'Confirm & Send SOS';
        return;
      }

      confirmButton.disabled = true;
      let error;
      try {
        ({ error } = await supabase.from('family_alerts').insert({
          user_id: senderId,
          target_user_id: targetId,
          kind: 'sos',
          title: 'Family SOS',
          message: reason,
          situation_reason: reason,
          latitude: gpsFix.latitude,
          longitude: gpsFix.longitude,
          status: 'active'
        }));
      } catch (requestError) {
        error = requestError instanceof Error ? requestError : new Error(String(requestError));
      }
      if (user?.id !== senderId) {
        close();
        window.toast(error ? 'The SOS was not sent because the account changed.' : 'The SOS was sent from the previous account.');
        return;
      }
      if (error) {
        confirmButton.disabled = false;
        window.toast(`SOS could not be sent: ${error.message}. Check that the updated Supabase schema is applied.`);
        return;
      }
      close();
      window.toast(`SOS alert sent to ${recipientName}.`);
    }
  });

  const box = document.querySelector('#overlay-root .modal');
  box.querySelector('#sos-sender-name').textContent = profile.display_name;
  familyMembers.forEach(member => {
    const option = document.createElement('option');
    option.value = member.member_id;
    option.textContent = member.display_name;
    box.querySelector('#sos-recipient').append(option);
  });
  const reasonInput = box.querySelector('#sos-situation');
  box.querySelectorAll('.sos-reason-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      reasonInput.value = chip.dataset.reason;
      reasonInput.focus();
    });
  });
  async function refreshLocation() {
    const status = box.querySelector('#sos-location-status');
    const button = box.querySelector('#refresh-sos-location');
    button.disabled = true;
    status.textContent = 'Getting a fresh GPS fix…';
    try {
      const position = await getSosPosition();
      gpsFix = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        timestamp: position.timestamp || Date.now()
      };
      status.textContent = `Current GPS location: ${gpsFix.latitude.toFixed(5)}, ${gpsFix.longitude.toFixed(5)}. This will be shared only with the selected recipient(s).`;
    } catch (error) {
      status.textContent = `Could not get GPS: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }
  box.querySelector('#refresh-sos-location').addEventListener('click', () => void refreshLocation());
  void refreshLocation();
}

async function requestNotifications() {
  if (!('Notification' in window)) {
    window.toast('This browser does not support notifications.');
    updateNotificationPermissionStatus();
    return;
  }
  if (Notification.permission === 'denied') {
    window.toast('Notifications are blocked for FamGuard. Allow them in this site’s browser settings.');
    updateNotificationPermissionStatus();
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    updateNotificationPermissionStatus();
    if (permission === 'granted' && user?.id) {
      await registerPushSubscription(user.id);
      registeredPushUserId = user.id;
      updateNotificationPermissionStatus();
      window.toast('Browser and background push notifications are enabled.');
    } else if (permission === 'granted') {
      window.toast('Browser notifications are enabled. Sign in to register for family push alerts.');
    } else {
      window.toast('Notification permission was not granted.');
    }
  } catch (error) {
    window.toast(`Notifications could not be enabled: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function previewSelectedSosSound() {
  try {
    await playNotificationSound(getSelectedSosSound(), getCustomSoundDataUrl());
  } catch (error) {
    window.toast(`Sound preview failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

sosSoundSelect.addEventListener('change', async () => {
  const sound = sosSoundSelect.value;
  if (sound === 'custom' && !getCustomSoundDataUrl()) {
    sosSoundSelect.value = getSelectedSosSound();
    window.toast('Upload an MP3 or WAV file before selecting a custom sound.');
    return;
  }
  await saveSosSoundPreference(sound);
  window.toast('SOS sound preference saved.');
});

document.getElementById('sound-preview').addEventListener('click', () => void previewSelectedSosSound());

customSoundFile.addEventListener('change', () => {
  const file = customSoundFile.files?.[0];
  if (!file) return;
  const extension = file.name.toLowerCase().split('.').pop();
  if (!['mp3', 'wav'].includes(extension)) {
    window.toast('Choose an MP3 or WAV audio file.');
    customSoundFile.value = '';
    return;
  }
  if (file.size > 1024 * 1024) {
    window.toast('Choose an audio file smaller than 1 MB so it fits in local browser storage.');
    customSoundFile.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onerror = () => {
    customSoundFile.value = '';
    window.toast('The selected audio file could not be read.');
  };
  reader.onload = async () => {
    if (typeof reader.result !== 'string') {
      window.toast('The selected audio file could not be stored.');
      return;
    }
    try {
      localStorage.setItem(customSoundKey(), reader.result);
    } catch (error) {
      window.toast(`Custom audio could not be saved in browser storage: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    sosSoundSelect.value = 'custom';
    await saveSosSoundPreference('custom');
    window.toast(`${file.name} is saved as your local SOS sound.`);
  };
  reader.readAsDataURL(file);
});

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
});

document.getElementById('sos-button').addEventListener('click', sendSos);
document.getElementById('account-button').addEventListener('click', openAccountDialog);
document.getElementById('edit-profile').addEventListener('click', () => openProfileDialog());
document.getElementById('settings-edit-profile').addEventListener('click', () => openProfileDialog());
document.getElementById('copy-family-code').addEventListener('click', copyFamilyCode);
document.getElementById('family-code-form').addEventListener('submit', event => void submitFamilyCode(event));
document.getElementById('family-message-form').addEventListener('submit', event => void sendFamilyMessage(event));
shareLocationToggle.addEventListener('change', updateLocationSharing);
locationToggle.addEventListener('change', () => {
  setLocationTrackingPreference(locationToggle.checked);
  if (locationToggle.checked) startLocationTracking();
  else void stopLocationTracking();
});
document.getElementById('sign-out-button').addEventListener('click', async () => {
  const signingOutUserId = user?.id;
  if (locationWatchId !== null) await stopLocationTracking();
  if (signingOutUserId) {
    try {
      await unregisterPushSubscription(signingOutUserId);
    } catch (error) {
      window.toast(`Background push subscription cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      registeredPushUserId = null;
      updateNotificationPermissionStatus();
    }
  }
  const { error } = await supabase.auth.signOut();
  if (error) window.toast(error.message);
});
document.getElementById('enable-notifications').addEventListener('click', requestNotifications);

async function refreshActiveSupabaseData() {
  if (!user || !supabase) return;
  const activeUserId = user.id;
  await loadProfile({ promptOnMissing: false, preserveOnError: true });
  if (user?.id !== activeUserId) return;

  const refreshResults = await Promise.allSettled([
    loadFamilyData(),
    loadTasks(),
    loadCalendarEvents()
  ]);
  if (user?.id !== activeUserId) return;
  const locationResults = await Promise.allSettled([loadFamilyLocations()]);
  const failedRefresh = [...refreshResults, ...locationResults]
    .find(result => result.status === 'rejected');
  if (failedRefresh?.status === 'rejected') throw failedRefresh.reason;
}

function setupPullToRefresh() {
  const indicator = document.createElement('div');
  indicator.className = 'pull-refresh-indicator';
  indicator.setAttribute('role', 'status');
  indicator.setAttribute('aria-live', 'polite');
  indicator.setAttribute('aria-label', 'Pull down to refresh');
  indicator.setAttribute('aria-hidden', 'true');
  indicator.innerHTML = '<span class="pull-refresh-ring" aria-hidden="true"></span>';
  document.body.append(indicator);

  const ignoredStartTargets = [
    '.topbar',
    '.home-calendar-handle',
    '.calendar-overlay-grab',
    '.calendar-overlay-open',
    '.calendar-overlay-closing',
    'button',
    'a',
    'input',
    'textarea',
    'select',
    '[contenteditable="true"]',
    '.leaflet-container',
    '.map-container',
    '.family-message-list',
    '.floating-launcher',
    '.floating-mini-root',
    '#splash:not(.hidden)'
  ].join(',');
  const pullThreshold = 72;
  let gesture = null;
  let refreshing = false;

  function pageIsAtTop() {
    return window.scrollY === 0
      && document.documentElement.scrollTop === 0
      && document.body.scrollTop === 0;
  }

  function hideIndicator() {
    indicator.classList.remove('is-visible', 'is-refreshing');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.setAttribute('aria-label', 'Pull down to refresh');
    indicator.style.removeProperty('--pull-refresh-offset');
  }

  async function runRefresh() {
    refreshing = true;
    indicator.classList.add('is-visible', 'is-refreshing');
    indicator.setAttribute('aria-hidden', 'false');
    indicator.setAttribute('aria-label', 'Refreshing family data');
    indicator.style.removeProperty('--pull-refresh-offset');
    const [refreshResult] = await Promise.allSettled([
      refreshActiveSupabaseData(),
      new Promise(resolve => window.setTimeout(resolve, 2000))
    ]);
    if (refreshResult.status === 'rejected') {
      window.toast(`FamGuard could not refresh: ${refreshResult.reason instanceof Error ? refreshResult.reason.message : String(refreshResult.reason)}`);
    }
    refreshing = false;
    hideIndicator();
  }

  document.addEventListener('touchstart', event => {
    if (refreshing || gesture || event.touches.length !== 1 || !pageIsAtTop()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(ignoredStartTargets)) return;
    const touch = event.touches[0];
    gesture = {
      identifier: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      distance: 0
    };
  }, { passive: true });

  document.addEventListener('touchmove', event => {
    if (!gesture || refreshing) return;
    const touch = Array.from(event.touches).find(item => item.identifier === gesture.identifier);
    if (!touch) return;
    const distance = touch.clientY - gesture.startY;
    if (!pageIsAtTop() || distance <= 0 || Math.abs(touch.clientX - gesture.startX) > distance) {
      gesture = null;
      hideIndicator();
      return;
    }
    gesture.distance = distance;
    if (distance > 8) event.preventDefault();
    if (distance > 12) {
      indicator.classList.add('is-visible');
      indicator.setAttribute('aria-hidden', 'false');
      indicator.style.setProperty('--pull-refresh-offset', `${Math.min((distance - 12) * 0.82, 58)}px`);
    }
  }, { passive: false });

  document.addEventListener('touchend', event => {
    if (!gesture || refreshing) return;
    const ended = Array.from(event.changedTouches).some(item => item.identifier === gesture.identifier);
    if (!ended) return;
    const shouldRefresh = gesture.distance >= pullThreshold && pageIsAtTop();
    gesture = null;
    if (shouldRefresh) void runRefresh();
    else hideIndicator();
  }, { passive: true });

  document.addEventListener('touchcancel', () => {
    gesture = null;
    if (!refreshing) hideIndicator();
  }, { passive: true });
}

setupPullToRefresh();

window.addEventListener('famguard:view-changed', event => {
  if (event.detail?.view === 'location' && liveMap) {
    requestAnimationFrame(() => liveMap.invalidateSize({ pan: false }));
  }
});
window.addEventListener('famguard:avatar-preference-changed', () => {
  renderProfile();
  renderFamilyMembers();
  renderFamilyLocations();
  renderFamilyMessages();
});
window.addEventListener('focus', updateNotificationPermissionStatus);
void App.addListener('appStateChange', ({ isActive }) => {
  if (!isActive || !user) return;
  void Promise.all([
    loadTasks(),
    loadCalendarEvents(),
    loadFamilyLocations({ silent: true }),
    loadPosts()
  ]).catch(error => {
    window.toast(`FamGuard could not refresh floating changes: ${error instanceof Error ? error.message : String(error)}`);
  });
}).catch(error => {
  window.toast(`FamGuard could not listen for floating-window changes: ${error instanceof Error ? error.message : String(error)}`);
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', event => {
    const message = event.data;
    if (message?.type === 'famguard:sos-action') {
      void handleSosNotificationAction(message.alertId, message.action || 'view-map');
    }
  });
}
updateNotificationPermissionStatus();
window.addEventListener('famguard:tasks-changed', () => {
  syncTasks();
  syncNativeOverlayState();
});
window.addEventListener('famguard:calendar-events-changed', () => {
  syncCalendarEvents();
  syncNativeOverlayState();
});

if (supabase) {
  renderAccount();
  supabase.auth.onAuthStateChange((_event, session) => setTimeout(() => loadSession(session), 0));
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) setStatus(`Supabase connection failed: ${error.message}`);
    else loadSession(data.session);
  });
  document.getElementById('new-post').onclick = () => {
    if (!user) {
      window.toast('Sign in to share a community post.');
      return;
    }
    submitCommunityPost();
  };
} else {
  renderAccount();
  renderProfile();
  renderFamilyMembers();
  renderFamilyRequests();
  renderFamilyLocations();
}