import React from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Check, Heart } from "lucide-react-native";

import { Avatar, TrustBadge } from "../../components/Avatar";
import { EmptyState } from "../../components/EmptyState";
import { PrimaryButton } from "../../components/Buttons";
import { ScreenHeader } from "../../components/ScreenHeader";
import { colors, spacing } from "../../constants/theme";
import { useDating } from "../../context/DatingContext";
import { useToast } from "../../context/ToastContext";
import type { AppStackParamList } from "../../navigation/types";

export function LikesYouScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const { incomingLikeProfiles, likedIds, likeProfile } = useDating();
  const { showToast } = useToast();

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ScreenHeader
        title="Likes You"
        subtitle={`${incomingLikeProfiles.length} people liked you`}
        large
      />
      {incomingLikeProfiles.length === 0 ? (
        <View style={styles.content}>
          <EmptyState
            icon={<Check size={22} color={colors.ink} strokeWidth={2.3} />}
            message="No new Likes! Like profiles so they can like you back."
          />
        </View>
      ) : (
        <FlatList
          data={incomingLikeProfiles}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const liked = likedIds.includes(item.id);
            return (
              <Pressable
                onPress={() =>
                  navigation.navigate("ProfileDetail", { profileId: item.id })
                }
                style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Avatar source={item.photo} size={58} online={item.online} initials={item.name} />
                <View style={styles.text}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name} numberOfLines={1}>
                      {item.name}, {item.age}
                    </Text>
                    {item.verified ? <TrustBadge kind="verified" size={16} /> : null}
                  </View>
                  <Text style={styles.city} numberOfLines={1}>
                    {item.city}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={liked ? `Liked ${item.name}` : `Like ${item.name} back`}
                  onPress={() => {
                    if (liked) {
                      showToast("You already liked this profile.", "info");
                      return;
                    }
                    void likeProfile(item.id);
                    showToast(`Like sent to ${item.name}.`, "success");
                  }}
                  style={styles.likeButton}
                >
                  <Heart size={16} color={colors.white} fill={colors.white} />
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}
      {incomingLikeProfiles.length === 0 ? (
        <View style={styles.footer}>
          <PrimaryButton
            label="CHECKOUT MATCHES"
            onPress={() => navigation.navigate("Premium", { source: "likes" })}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  content: { flex: 1, justifyContent: "center", paddingBottom: spacing.lg },
  list: { paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  text: { flex: 1, gap: 2 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { fontSize: 14, fontWeight: "800", color: colors.ink },
  city: { fontSize: 11.5, color: colors.muted },
  likeButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: { paddingHorizontal: spacing.xl, paddingBottom: spacing.lg },
});
