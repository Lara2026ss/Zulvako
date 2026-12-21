export function generateCleanBaseplateRbxlx(placeTitle = "Zulvako Baseplate") {
  return `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">
  <External>null</External>
  <External>nil</External>
  <Item class="Workspace" referent="RBX0001">
    <Properties>
      <string name="Name">Workspace</string>
      <float name="Gravity">196.2</float>
      <bool name="StreamingEnabled">true</bool>
    </Properties>
    <Item class="Camera" referent="RBX0002">
      <Properties>
        <string name="Name">Camera</string>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>22</Y><Z>32</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>0.89442718</R11><R12>0.44721359</R12>
          <R20>0</R20><R21>-0.44721359</R21><R22>0.89442718</R22>
        </CoordinateFrame>
        <float name="FieldOfView">70</float>
      </Properties>
    </Item>
    <Item class="Terrain" referent="RBX0003">
      <Properties>
        <string name="Name">Terrain</string>
        <bool name="Anchored">true</bool>
      </Properties>
    </Item>
    <Item class="Part" referent="RBX0004">
      <Properties>
        <string name="Name">Baseplate</string>
        <bool name="Anchored">true</bool>
        <bool name="Locked">true</bool>
        <Vector3 name="size"><X>2048</X><Y>16</Y><Z>2048</Z></Vector3>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>-8</Y><Z>0</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>1</R11><R12>0</R12>
          <R20>0</R20><R21>0</R21><R22>1</R22>
        </CoordinateFrame>
        <Color3uint8 name="Color3uint8">4284702562</Color3uint8>
        <token name="Material">256</token>
      </Properties>
      <Item class="Texture" referent="RBX0005">
        <Properties>
          <string name="Name">Texture</string>
          <Content name="Texture"><url>rbxassetid://6372755229</url></Content>
          <token name="Face">1</token>
          <float name="StudsPerTileU">8</float>
          <float name="StudsPerTileV">8</float>
          <float name="Transparency">0.8</float>
        </Properties>
      </Item>
    </Item>
    <Item class="SpawnLocation" referent="RBX0006">
      <Properties>
        <string name="Name">SpawnLocation</string>
        <bool name="Anchored">true</bool>
        <bool name="Neutral">true</bool>
        <int name="Duration">0</int>
        <Vector3 name="size"><X>12</X><Y>1</Y><Z>12</Z></Vector3>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>0.5</Y><Z>0</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>1</R11><R12>0</R12>
          <R20>0</R20><R21>0</R21><R22>1</R22>
        </CoordinateFrame>
      </Properties>
      <Item class="Decal" referent="RBX0007">
        <Properties>
          <string name="Name">Decal</string>
          <Content name="Texture"><url>rbxasset://textures/SpawnLocation.png</url></Content>
          <token name="Face">1</token>
        </Properties>
      </Item>
    </Item>
  </Item>
  <Item class="Lighting" referent="RBX0010">
    <Properties>
      <string name="Name">Lighting</string>
      <float name="Brightness">3</float>
      <float name="ClockTime">14.5</float>
      <bool name="GlobalShadows">true</bool>
      <Color3 name="Ambient"><R>0.27</R><G>0.27</G><B>0.27</B></Color3>
      <Color3 name="OutdoorAmbient"><R>0.5</R><G>0.5</G><B>0.5</B></Color3>
    </Properties>
    <Item class="Atmosphere" referent="RBX0011">
      <Properties>
        <string name="Name">Atmosphere</string>
        <float name="Density">0.3</float>
      </Properties>
    </Item>
    <Item class="Sky" referent="RBX0012">
      <Properties><string name="Name">Sky</string></Properties>
    </Item>
  </Item>
  <Item class="ReplicatedFirst" referent="RBX0020"><Properties><string name="Name">ReplicatedFirst</string></Properties></Item>
  <Item class="ReplicatedStorage" referent="RBX0021"><Properties><string name="Name">ReplicatedStorage</string></Properties></Item>
  <Item class="ServerScriptService" referent="RBX0022"><Properties><string name="Name">ServerScriptService</string></Properties></Item>
  <Item class="ServerStorage" referent="RBX0023"><Properties><string name="Name">ServerStorage</string></Properties></Item>
  <Item class="StarterGui" referent="RBX0024"><Properties><string name="Name">StarterGui</string></Properties></Item>
  <Item class="StarterPack" referent="RBX0025"><Properties><string name="Name">StarterPack</string></Properties></Item>
  <Item class="StarterPlayer" referent="RBX0026">
    <Properties><string name="Name">StarterPlayer</string></Properties>
    <Item class="StarterPlayerScripts" referent="RBX0027"><Properties><string name="Name">StarterPlayerScripts</string></Properties></Item>
    <Item class="StarterCharacterScripts" referent="RBX0028"><Properties><string name="Name">StarterCharacterScripts</string></Properties></Item>
  </Item>
  <Item class="SoundService" referent="RBX0029"><Properties><string name="Name">SoundService</string></Properties></Item>
  <Item class="Teams" referent="RBX0030"><Properties><string name="Name">Teams</string></Properties></Item>
  <Item class="TextChatService" referent="RBX0031"><Properties><string name="Name">TextChatService</string></Properties></Item>
</roblox>
`;
}
