/* global jest, beforeEach, afterEach */
// Mock Platform before any other imports
// WatermelonDB's development-only queue warning timer is diagnostic and must
// not keep the Jest process alive after a concurrent writer test completes.
const jestSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) => {
  const timer = jestSetTimeout(callback, delay, ...args);
  if (delay === 1500 && typeof timer === 'object' && timer !== null && 'unref' in timer) {
    const stack = new Error().stack;
    if (stack?.includes('@nozbe/watermelondb/Database/WorkQueue')) {
      timer.unref();
    }
  }
  return timer;
};

jest.mock('react-native/Libraries/Utilities/Platform', () => {
  const Platform = {
    OS: 'ios',
    Version: '14.0',
    select: jest.fn(obj => obj.ios || obj.default || obj.native),
    constants: {},
    isPad: false,
    isTVOS: false,
    isTV: false,
  };
  return {
    __esModule: true,
    default: Platform,
    ...Platform, // Also export as named exports
  };
});

// Mock database adapter to use LokiJS for tests
jest.mock('@/src/data/database/adapter', () =>
  jest.requireActual('./src/data/database/adapter.ts'),
);

jest.mock('react-native-launch-arguments', () => ({
  LaunchArguments: {
    value: jest.fn(() => ({})),
  },
}));

// RN's jest Modal mock requireActual's the native module and crashes without
// getConstants. Use a View stand-in so overlay hosts can render in tests.
jest.mock('react-native/Libraries/Modal/Modal', () => {
  const React = require('react');
  const { View } = require('react-native');
  function MockModal({ children, visible = true, ...props }) {
    if (!visible) return null;
    return React.createElement(View, props, children);
  }
  MockModal.displayName = 'Modal';
  return { __esModule: true, default: MockModal };
});

// Mock MMKV with an in-memory store so tests that round-trip keys actually work.
jest.mock('react-native-mmkv', () => {
  const createMemoryMMKV = () => {
    const store = new Map();
    return {
      set: jest.fn((key, value) => {
        store.set(key, value);
      }),
      getString: jest.fn(key => {
        const value = store.get(key);
        return typeof value === 'string' ? value : undefined;
      }),
      getNumber: jest.fn(key => {
        const value = store.get(key);
        return typeof value === 'number' ? value : undefined;
      }),
      getBoolean: jest.fn(key => {
        const value = store.get(key);
        return typeof value === 'boolean' ? value : undefined;
      }),
      getBuffer: jest.fn(key => {
        const value = store.get(key);
        return value instanceof ArrayBuffer ? value : undefined;
      }),
      contains: jest.fn(key => store.has(key)),
      delete: jest.fn(key => store.delete(key)),
      remove: jest.fn(key => store.delete(key)),
      getAllKeys: jest.fn(() => [...store.keys()]),
      clearAll: jest.fn(() => {
        store.clear();
      }),
      recrypt: jest.fn(),
      onValueChanged: jest.fn(),
    };
  };
  return {
    createMMKV: jest.fn().mockImplementation(() => createMemoryMMKV()),
  };
});

// Mock Native Modules and Device Info
jest.mock('react-native/Libraries/Utilities/NativeDeviceInfo', () => ({
  default: {
    getConstants: () => ({
      Dimensions: {
        window: { fontScale: 1, height: 1334, scale: 2, width: 750 },
        screen: { fontScale: 1, height: 1334, scale: 2, width: 750 },
      },
    }),
  },
}));

jest.mock('react-native/Libraries/Utilities/Dimensions', () => ({
  __esModule: true,
  default: {
    get: key => ({ width: 750, height: 1334, scale: 2, fontScale: 1 }),
    set: () => {},
    addEventListener: () => ({ remove: () => {} }),
    removeEventListener: () => {},
  },
}));

jest.mock('react-native/Libraries/Utilities/PixelRatio', () => ({
  __esModule: true,
  default: {
    get: () => 2,
    getFontScale: () => 1,
    getPixelSizeForLayoutSize: size => size * 2,
    roundToNearestPixel: size => size,
  },
}));

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter');

// Mock Share API
jest.mock('react-native/Libraries/Share/Share', () => {
  const shareFn = jest.fn().mockImplementation(content => {
    if (!content || (!content.message && !content.url)) {
      return Promise.reject(new Error('Nothing to share'));
    }
    return Promise.resolve({ action: 'sharedAction' });
  });
  return {
    __esModule: true,
    default: { share: shareFn },
    share: shareFn,
  };
});

// Mock StatusBar
jest.mock('react-native/Libraries/Components/StatusBar/StatusBar', () => {
  return {
    __esModule: true,
    default: () => null,
  };
});

// Mock Expo modules
jest.mock('expo-font');
jest.mock('expo-asset');
jest.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 0, MIN: 1, LOW: 2, DEFAULT: 3, HIGH: 4, MAX: 5 },
  SchedulableTriggerInputTypes: {
    CALENDAR: 'calendar',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  cancelScheduledNotificationAsync: jest.fn(),
  dismissNotificationAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  getNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', canAskAgain: true }),
  getPresentedNotificationsAsync: jest.fn().mockResolvedValue([]),
  removeNotificationSubscription: jest.fn(),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', canAskAgain: true }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notification-id'),
  setNotificationChannelAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
}));
jest.mock('expo-device', () => ({
  deviceName: 'Test Device',
  modelName: 'Test Model',
  osName: 'iOS',
  osVersion: '14.0',
  deviceType: 1, // PHONE
  DeviceType: {
    UNKNOWN: 0,
    PHONE: 1,
    TABLET: 2,
    TV: 3,
    DESKTOP: 4,
  },
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', currencyCode: 'USD' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
  useCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));
jest.mock(
  '@react-navigation/native',
  () => ({
    ThemeProvider: children => children,
    useTheme: () => ({
      colors: {
        primary: '#007AFF',
        background: '#FFFFFF',
        card: '#FFFFFF',
        text: '#000000',
        border: '#E5E5E5',
        notification: '#FF3B30',
      },
      fonts: {
        regular: { fontFamily: 'System', fontWeight: '400' },
        medium: { fontFamily: 'System', fontWeight: '500' },
        bold: { fontFamily: 'System', fontWeight: '700' },
        heavy: { fontFamily: 'System', fontWeight: '900' },
      },
    }),
  }),
  // Not a project dependency / not in the lockfile; CI installs omit it.
  { virtual: true },
);
jest.mock('expo-router', () => ({
  useFocusEffect: effect => require('react').useEffect(effect, [effect]),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
  }),
  useNavigation: () => ({
    isFocused: () => true,
  }),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  usePathname: () => '/',
  Link: 'Link',
  Stack: {
    Screen: 'Screen',
  },
}));

jest.mock('expo-file-system', () => {
  class MockDirectory {
    uri;
    exists = true;
    constructor(uri) {
      this.uri = uri;
    }
    create() {}
  }
  class MockFile {
    uri;
    exists = true;
    constructor(uri) {
      this.uri = uri;
    }
  }
  return {
    documentDirectory: 'test-dir/',
    writeAsStringAsync: jest.fn(),
    readAsStringAsync: jest.fn(),
    Paths: {
      document: {
        uri: 'test-dir/',
      },
      cache: {
        uri: 'test-cache-dir/',
      },
    },
    Directory: MockDirectory,
    File: MockFile,
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 2,
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 4,
    getItemAsync: jest.fn(async key => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key, value) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async key => {
      store.delete(key);
    }),
  };
});

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  shareAsync: jest.fn().mockResolvedValue({}),
}));

// Mock native crypto and nitro modules
jest.mock('react-native-quick-crypto', () => ({
  randomUUID: () => 'test-uuid-' + Math.random(),
  default: {
    randomUUID: () => 'test-uuid-' + Math.random(),
  },
}));

// Mock NitroModules TurboModule
jest.mock('react-native/Libraries/TurboModule/TurboModuleRegistry', () => ({
  getEnforcing: name => ({}),
  get: name => ({}),
}));

jest.mock('react-native-nitro-modules', () => ({
  NitroModules: {
    createHybridObject: jest.fn().mockReturnValue({}),
  },
  createNitroModule: jest.fn(),
}));

// Mock PostHog
jest.mock('posthog-react-native', () => {
  return {
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
      capture: jest.fn(),
      identify: jest.fn(),
      reset: jest.fn(),
    })),
    PostHogProvider: ({ children }) => children,
    usePostHog: () => ({
      capture: jest.fn(),
    }),
  };
});

// Mock Sentry
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
  addBreadcrumb: jest.fn(),
  setUser: jest.fn(),
  setTag: jest.fn(),
  setExtra: jest.fn(),
  setContext: jest.fn(),
  reactNavigationIntegration: jest.fn(),
  reactNativeTracingIntegration: jest.fn(),
  mobileReplayIntegration: jest.fn(),
}));

// Global fetch mock to prevent network hangs
global.fetch = jest.fn().mockImplementation(() =>
  Promise.resolve({
    ok: true,
    json: () => Promise.resolve({}),
    text: () => Promise.resolve(''),
  }),
);

// Mock I18nManager
jest.mock('react-native/Libraries/ReactNative/I18nManager', () => ({
  isRTL: false,
  allowRTL: jest.fn(),
  forceRTL: jest.fn(),
  getConstants: () => ({
    isRTL: false,
  }),
}));

// Mock Reanimated
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const Animated = {
    call: jest.fn(),
    View,
    Text: View,
    ScrollView: View,
    Image: View,
    createAnimatedComponent: jest.fn(c => c),
  };
  return {
    __esModule: true,
    default: Animated,
    useSharedValue: jest.fn(val => {
      const shared = { value: val };
      shared.get = () => shared.value;
      shared.set = next => {
        shared.value = typeof next === 'function' ? next(shared.value) : next;
      };
      return shared;
    }),
    useDerivedValue: jest.fn(fn => ({
      get value() {
        return fn();
      },
      get: () => fn(),
    })),
    useAnimatedStyle: jest.fn(fn => {
      return typeof fn === 'function' ? fn() : {};
    }),
    useAnimatedGestureHandler: jest.fn(handlers => ({})),
    useAnimatedScrollHandler: jest.fn(fn => ({})),
    withTiming: jest.fn((toValue, config, cb) => toValue),
    withSpring: jest.fn((toValue, config, cb) => toValue),
    withDecay: jest.fn((config, cb) => 0),
    cancelAnimation: jest.fn(),
    runOnJS: jest.fn(fn => fn),
    runOnUI: jest.fn(fn => fn),
    useEvent: jest.fn(() => jest.fn()),
    interpolate: jest.fn((x, input, output, type) => 0),
    Extrapolation: { CLAMP: 'clamp' },
    View: View,
    Text: View,
    ScrollView: View,
    Image: View,
    createAnimatedComponent: jest.fn(c => c),
    FadeIn: { duration: jest.fn(() => ({ delay: jest.fn() })) },
    FadeOut: { duration: jest.fn(() => ({ delay: jest.fn() })) },
    SlideInRight: { duration: jest.fn(() => ({ delay: jest.fn() })) },
    SlideOutLeft: { duration: jest.fn(() => ({ delay: jest.fn() })) },
    Easing: {
      in: jest.fn(fn => fn),
      out: jest.fn(fn => fn),
      inOut: jest.fn(fn => fn),
      cubic: 'cubic',
    },
  };
});

// Mock Moti
jest.mock('moti', () => {
  const { View } = require('react-native');
  return {
    View,
    AnimatePresence: ({ children }) => children,
    MotiView: View,
    useAnimationState: () => ({
      transitionTo: jest.fn(),
    }),
    useDynamicAnimation: () => ({
      animateTo: jest.fn(),
    }),
  };
});

jest.mock('react-native-pager-view', () => {
  const React = require('react');
  const { View } = require('react-native');
  class PagerView extends React.Component {
    setPage() {}
    setPageWithoutAnimation() {}
    render() {
      return React.createElement(View, null, this.props.children);
    }
  }
  return { __esModule: true, default: PagerView };
});

// Mock Gesture Handler
jest.mock('react-native-gesture-handler', () => {
  const { View, ScrollView } = require('react-native');
  return {
    Gesture: jest.requireActual('./src/testing/gestureMock').Gesture,
    GestureDetector: View,
    GestureHandlerRootView: View,
    Swipeable: View,
    DrawerLayout: View,
    State: {},
    ScrollView: ScrollView,
    LegacyScrollView: ScrollView,
    Slider: View,
    Switch: View,
    TextInput: View,
    ToolbarAndroid: View,
    ViewPagerAndroid: View,
    WebView: View,
    NativeViewGestureHandler: View,
    TapGestureHandler: View,
    FlingGestureHandler: View,
    ForceTouchGestureHandler: View,
    LongPressGestureHandler: View,
    PanGestureHandler: View,
    PinchGestureHandler: View,
    RotationGestureHandler: View,
    RawButton: View,
    BaseButton: View,
    RectButton: View,
    BorderlessButton: View,
    FlatList: View,
    gestureHandlerRootHOC: jest.fn(c => c),
    Directions: {},
  };
});

// The RN Jest keyboard mock returns undefined by default. KeyboardAvoidingView
// retains subscriptions and calls remove() on unmount, as it does on a device.
beforeEach(() => {
  const { Keyboard } = require('react-native');
  if (Keyboard?.addListener) {
    jest.spyOn(Keyboard, 'addListener').mockReturnValue({ remove: jest.fn() });
  }
});

afterEach(async () => {
  jest.clearAllMocks();
  const queuePath = require.resolve('./src/services/RebuildQueueService');
  if (!require.cache[queuePath]) return;
  const { rebuildQueueService } = require(queuePath);
  if (!rebuildQueueService?.flush || !rebuildQueueService?.stop) return;
  try {
    await rebuildQueueService.flush();
  } finally {
    rebuildQueueService.stop();
  }
});

jest.mock('react-native-worklets', () => ({
  createWorkletRuntime: jest.fn(config => ({ name: config.name })),
  runOnRuntimeAsync: jest.fn((_runtime, worklet, ...args) =>
    Promise.resolve().then(() => worklet(...args)),
  ),
}));
