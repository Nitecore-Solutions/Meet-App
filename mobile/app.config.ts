import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "PagalPagal",
  slug: "pagalpagal",
  version: "1.0.3",
  orientation: "portrait",
  userInterfaceStyle: "light",
  scheme: "pagalpagal",
  icon: "./assets/icon.png",
  extra: {
    ...config.extra,
    eas: {
      projectId: "3aa4ab24-c44e-4d0f-8dce-c2e1054c8a9d",
    },
  },
  plugins: [
    [
      "expo-splash-screen",
      {
        backgroundColor: "#FAF9FC",
        image: "./assets/splash-icon.png",
        imageWidth: 160,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission:
          "Allow PagalPagal to access your photos so you can add profile pictures and share photos in chat.",
      },
    ],
    "expo-sharing",
  ],
  ios: {
    supportsTablet: false,
    bundleIdentifier: "com.pagalpagal.app",
  },
  android: {
    package: "com.pintucharan.pagalpagal",
    versionCode: 5,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#FF5A1F",
    },
    permissions: [
      "INTERNET",
      "ACCESS_NETWORK_STATE",
      "READ_MEDIA_IMAGES",
      "READ_MEDIA_VIDEO",
      "READ_EXTERNAL_STORAGE",
    ],
  },
  web: {
    favicon: "./assets/favicon.png",
  },
});
