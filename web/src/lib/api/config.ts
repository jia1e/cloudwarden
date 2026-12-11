import { apiRequest } from "./client";

export type ClientConfig = {
  settings?: {
    disableUserRegistration?: boolean;
    suppressOnboardingInterstitials?: boolean;
  };
  cloudwarden?: {
    emailChangeEnabled?: boolean;
    emergencyInviteEnabled?: boolean;
  };
};

export async function getClientConfig(): Promise<ClientConfig> {
  return await apiRequest<ClientConfig>("/api/config");
}
