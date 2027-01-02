import { execSync } from 'child_process';
import { ConfigContext, ExpoConfig } from 'expo/config';
import appVariants from './app-variants.json';
import appVersion from './app-version.json';

// Automatically generate PNG assets from the SVG if they don't exist, are out of date, or during prebuild
try {
  execSync('node ./scripts/generate-assets.js', { stdio: ['ignore', 'ignore', 'inherit'] });
} catch (e) {
  console.warn('Asset generation failed:', e);
}

const getGitCommit = () => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch (e) {
    console.warn('Could not fetch git commit', e);
    return '';
  }
};

const gitCommit = getGitCommit();

// Both OAuth clients are used by different EAS environments. Keep both callback
// schemes in generated iOS projects so prebuild cannot drop the inactive client.
const googleIosUrlSchemes = [
  'com.googleusercontent.apps.151156364497-tc8lss33d0mlqf38fdpb2d7eeaftojh0',
  'com.googleusercontent.apps.151156364497-oi7vgrbq7eh3cmnhohcl2dr17os3soto',
];

type AppVariant = keyof typeof appVariants;

const variant = (process.env.APP_VARIANT ?? 'production') as AppVariant;
const appConfig = appVariants[variant];

if (!appConfig) {
  throw new Error(
    `Unknown APP_VARIANT "${variant}". Expected one of: ${Object.keys(appVariants).join(', ')}.`,
  );
}

const bundledFonts = [
  {
    fontFamily: 'DMSerifDisplay-Regular',
    path: 'node_modules/@expo-google-fonts/dm-serif-display/400Regular/DMSerifDisplay_400Regular.ttf',
    weight: 400,
  },
  {
    fontFamily: 'InstrumentSans-Regular',
    path: 'node_modules/@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf',
    weight: 400,
  },
  {
    fontFamily: 'InstrumentSans-Medium',
    path: 'node_modules/@expo-google-fonts/instrument-sans/500Medium/InstrumentSans_500Medium.ttf',
    weight: 500,
  },
  {
    fontFamily: 'InstrumentSans-SemiBold',
    path: 'node_modules/@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf',
    weight: 600,
  },
  {
    fontFamily: 'InstrumentSans-Bold',
    path: 'node_modules/@expo-google-fonts/instrument-sans/700Bold/InstrumentSans_700Bold.ttf',
    weight: 700,
  },
  {
    fontFamily: 'Raleway-Regular',
    path: 'node_modules/@expo-google-fonts/raleway/400Regular/Raleway_400Regular.ttf',
    weight: 400,
  },
  {
    fontFamily: 'Raleway-Medium',
    path: 'node_modules/@expo-google-fonts/raleway/500Medium/Raleway_500Medium.ttf',
    weight: 500,
  },
  {
    fontFamily: 'Raleway-SemiBold',
    path: 'node_modules/@expo-google-fonts/raleway/600SemiBold/Raleway_600SemiBold.ttf',
    weight: 600,
  },
  {
    fontFamily: 'Raleway-Bold',
    path: 'node_modules/@expo-google-fonts/raleway/700Bold/Raleway_700Bold.ttf',
    weight: 700,
  },
  {
    fontFamily: 'Inter-Regular',
    path: 'node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf',
    weight: 400,
  },
  {
    fontFamily: 'Inter-Medium',
    path: 'node_modules/@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf',
    weight: 500,
  },
  {
    fontFamily: 'Inter-SemiBold',
    path: 'node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf',
    weight: 600,
  },
  {
    fontFamily: 'Inter-Bold',
    path: 'node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
    weight: 700,
  },
  {
    fontFamily: 'CrimsonText-Regular',
    path: 'node_modules/@expo-google-fonts/crimson-text/400Regular/CrimsonText_400Regular.ttf',
    weight: 400,
  },
] as const;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: appConfig.name,
  slug: 'full-frills-balance',
  version: appVersion.version,
  // expo-updates is currently embedded-only (no updates.url and no EAS Update channel);
  // runtimeVersion is therefore inert until EAS Update is configured.
  // When enabling OTA, use `eas update:configure` rather than hand-editing this value.
  runtimeVersion: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'fullfrillsbalance',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    bundleIdentifier: appConfig.iosBundleIdentifier,
    infoPlist: {
      CFBundleURLTypes: [
        { CFBundleURLSchemes: ['fullfrillsbalance', appConfig.iosBundleIdentifier] },
        { CFBundleURLSchemes: googleIosUrlSchemes },
      ],
    },
  },
  android: {
    adaptiveIcon: {
      backgroundColor: '#0A0A0C',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Gradle build types derive dev/preview IDs from this stable production base.
    package: appVariants.production.androidApplicationId,
    permissions: ['READ_SMS', 'RECEIVE_SMS'],
    blockedPermissions: [
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
    ],
  },
  web: {
    // MMKV is browser-only, so web builds must not prerender routes in Node.
    output: 'single',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-secure-store',
    'expo-background-task',
    ...(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.endsWith('.apps.googleusercontent.com')
      ? [
          [
            '@react-native-google-signin/google-signin',
            {
              iosUrlScheme: `com.googleusercontent.apps.${process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '')}`,
            },
          ] as [string, { iosUrlScheme: string }],
        ]
      : []),
    [
      'expo-font',
      {
        android: {
          fonts: bundledFonts.map(({ fontFamily, path, weight }) => ({
            fontFamily,
            fontDefinitions: [{ path, weight }],
          })),
        },
        ios: {
          fonts: bundledFonts.map(({ path }) => path),
        },
      },
    ],
    'expo-sharing',
    'expo-sqlite',
    'expo-status-bar',
    'expo-web-browser',
    '@lovesworking/watermelondb-expo-plugin-sdk-52-plus',
    ['expo-router', { asyncRoutes: false }],
    [
      'expo-splash-screen',
      {
        image: './assets/images/icon.png',
        imageWidth: 180,
        resizeMode: 'contain',
        backgroundColor: '#F5F5FA',
        dark: {
          backgroundColor: '#0A0A0C',
        },
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          extraProguardRules: `-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }
-keep,allowobfuscation,allowshrinking class com.facebook.react.** { *; }
-keep class com.facebook.hermes.unicode.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class expo.modules.** { *; }
-keepclassmembers class * { @expo.modules.core.interfaces.ExpoMethod *; }
-keep class io.sentry.** { *; }
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
-keep class com.nozbe.watermelondb.** { *; }
-keep class com.nozbe.watermelondb.jsi.** { *; }`,
          packagingOptions: {
            pickFirst: ['**/libc++_shared.so'],
            jniLibs: {
              useLegacyPackaging: false,
            },
          },
          ndkVersion: '27.1.12297006',
        },
        ios: {
          deploymentTarget: '16.4',
          // React Native 0.88.0's downloaded Core artifact lacks its module map here.
          buildReactNativeFromSource: true,
        },
      },
    ],
    'react-native-quick-crypto',
    'expo-localization',
    './plugins/withOptionalAndroidFeatures',
    './plugins/withGradleOptimizations',
    './plugins/withAndroidBuildVariants',
    './plugins/withJournalLauncherWidget',
    './modules/expo-sms-inbox/app.plugin.js',
    [
      'expo-notifications',
      {
        icon: './assets/images/icon.png',
        color: '#ffffff',
        sounds: [],
      },
    ],
    [
      '@sentry/react-native',
      {
        url: 'https://sentry.io/',
        project: 'react-native',
        organization: 'full-frills-balance',
      },
    ],
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Allow Full Frills to access the microphone for transaction parsing.',
        speechRecognitionPermission: 'Allow Full Frills to recognize your speech.',
      },
    ],
    [
      'expo-detox-config-plugin',
      {
        subdomains: '*',
      },
    ],
    // After expo-detox-config-plugin: stock DetoxTest.java is replaced with Hermes profiler hooks.
    './plugins/withDetoxHermesProfiler',
    [
      'expo-dev-launcher',
      {
        skipOnboarding: true,
        showMenuAtLaunch: false,
        ios: {
          toolsButton: false,
        },
      },
    ],
    './plugins/withXcodeAmbiguousDependencies',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    appVariant: variant,
    // The custom +not-found route is the only user-facing fallback; hide the
    // Expo Router sitemap so its route list cannot be reached directly.
    router: {
      sitemap: false,
    },
    e2eHarnessEnabled: process.env.EXPO_PUBLIC_E2E === '1',
    e2eSeedProfile: process.env.EXPO_PUBLIC_E2E_SEED_PROFILE,
    eas: {
      projectId: 'a9311be4-71b9-448c-b147-cb38ef622218',
    },
    gitCommit,
  },
  owner: 'sscsps',
});
