// The names of the tags photos carry, from the TIFF 6.0, EXIF 3.0 and DNG 1.7 specifications; written as they write them.

/** IFD0: TIFF's own and TIFF/EP's. */
export const TIFF_TAGS: Readonly<Record<number, string>> = {
  0x00fe: 'NewSubfileType', 0x00ff: 'SubfileType', 0x0100: 'ImageWidth', 0x0101: 'ImageLength', 0x0102: 'BitsPerSample',
  0x0103: 'Compression', 0x0106: 'PhotometricInterpretation', 0x010a: 'FillOrder', 0x010d: 'DocumentName',
  0x010e: 'ImageDescription', 0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0115: 'SamplesPerPixel',
  0x0116: 'RowsPerStrip', 0x011a: 'XResolution', 0x011b: 'YResolution', 0x011c: 'PlanarConfiguration', 0x0128: 'ResolutionUnit',
  0x012d: 'TransferFunction', 0x0131: 'Software', 0x0132: 'DateTime', 0x013b: 'Artist', 0x013c: 'HostComputer', 0x013d: 'Predictor',
  0x013e: 'WhitePoint', 0x013f: 'PrimaryChromaticities', 0x0142: 'TileWidth', 0x0143: 'TileLength', 0x0152: 'ExtraSamples',
  0x0153: 'SampleFormat', 0x0211: 'YCbCrCoefficients', 0x0212: 'YCbCrSubSampling', 0x0213: 'YCbCrPositioning',
  0x0214: 'ReferenceBlackWhite', 0x4746: 'Rating', 0x4749: 'RatingPercent', 0x828d: 'CFARepeatPatternDim', 0x828e: 'CFAPattern',
  0x8298: 'Copyright', 0x83bb: 'IPTC', 0x8649: 'PhotoshopSettings', 0x8773: 'ICCProfile', 0x9216: 'TIFFEPStandardID',
  0x9c9b: 'XPTitle', 0x9c9c: 'XPComment', 0x9c9d: 'XPAuthor', 0x9c9e: 'XPKeywords', 0x9c9f: 'XPSubject', 0xc4a5: 'PrintIM',
};

export const EXIF_TAGS: Readonly<Record<number, string>> = {
  0x829a: 'ExposureTime', 0x829d: 'FNumber', 0x8822: 'ExposureProgram', 0x8824: 'SpectralSensitivity', 0x8827: 'ISOSpeedRatings',
  0x8828: 'OECF', 0x8830: 'SensitivityType', 0x8831: 'StandardOutputSensitivity', 0x8832: 'RecommendedExposureIndex',
  0x8833: 'ISOSpeed', 0x8834: 'ISOSpeedLatitudeyyy', 0x8835: 'ISOSpeedLatitudezzz', 0x9000: 'ExifVersion',
  0x9003: 'DateTimeOriginal', 0x9004: 'DateTimeDigitized', 0x9010: 'OffsetTime', 0x9011: 'OffsetTimeOriginal',
  0x9012: 'OffsetTimeDigitized', 0x9101: 'ComponentsConfiguration', 0x9102: 'CompressedBitsPerPixel', 0x9201: 'ShutterSpeedValue',
  0x9202: 'ApertureValue', 0x9203: 'BrightnessValue', 0x9204: 'ExposureBiasValue', 0x9205: 'MaxApertureValue',
  0x9206: 'SubjectDistance', 0x9207: 'MeteringMode', 0x9208: 'LightSource', 0x9209: 'Flash', 0x920a: 'FocalLength',
  0x9214: 'SubjectArea', 0x927c: 'MakerNote', 0x9286: 'UserComment', 0x9290: 'SubsecTime', 0x9291: 'SubsecTimeOriginal',
  0x9292: 'SubsecTimeDigitized', 0x9400: 'Temperature', 0x9401: 'Humidity', 0x9402: 'Pressure', 0x9403: 'WaterDepth',
  0x9404: 'Acceleration', 0x9405: 'CameraElevationAngle', 0xa000: 'FlashPixVersion', 0xa001: 'ColorSpace',
  0xa002: 'PixelXDimension', 0xa003: 'PixelYDimension', 0xa004: 'RelatedSoundFile', 0xa20b: 'FlashEnergy',
  0xa20c: 'SpatialFrequencyResponse', 0xa20e: 'FocalPlaneXResolution', 0xa20f: 'FocalPlaneYResolution',
  0xa210: 'FocalPlaneResolutionUnit', 0xa214: 'SubjectLocation', 0xa215: 'ExposureIndex', 0xa217: 'SensingMethod',
  0xa300: 'FileSource', 0xa301: 'SceneType', 0xa302: 'CFAPattern', 0xa401: 'CustomRendered', 0xa402: 'ExposureMode',
  0xa403: 'WhiteBalance', 0xa404: 'DigitalZoomRatio', 0xa405: 'FocalLenIn35mmFilm', 0xa406: 'SceneCaptureType',
  0xa407: 'GainControl', 0xa408: 'Contrast', 0xa409: 'Saturation', 0xa40a: 'Sharpness', 0xa40b: 'DeviceSettingDescription',
  0xa40c: 'SubjectDistanceRange', 0xa420: 'ImageUniqueID', 0xa430: 'CameraOwnerName', 0xa431: 'BodySerialNumber',
  0xa432: 'LensSpecification', 0xa433: 'LensMake', 0xa434: 'LensModel', 0xa435: 'LensSerialNumber', 0xa436: 'ImageTitle',
  0xa437: 'Photographer', 0xa438: 'ImageEditor', 0xa439: 'CameraFirmware', 0xa43a: 'RAWDevelopingSoftware',
  0xa43b: 'ImageEditingSoftware', 0xa43c: 'MetadataEditingSoftware', 0xa460: 'CompositeImage',
  0xa461: 'SourceImageNumberOfCompositeImage', 0xa462: 'SourceExposureTimesOfCompositeImage', 0xa500: 'Gamma',
};

export const GPS_TAGS: Readonly<Record<number, string>> = {
  0: 'VersionID', 1: 'LatitudeRef', 2: 'Latitude', 3: 'LongitudeRef', 4: 'Longitude', 5: 'AltitudeRef', 6: 'Altitude', 7: 'TimeStamp',
  8: 'Satellites', 9: 'Status', 10: 'MeasureMode', 11: 'DOP', 12: 'SpeedRef', 13: 'Speed', 14: 'TrackRef', 15: 'Track',
  16: 'ImgDirectionRef', 17: 'ImgDirection', 18: 'MapDatum', 19: 'DestLatitudeRef', 20: 'DestLatitude', 21: 'DestLongitudeRef',
  22: 'DestLongitude', 23: 'DestBearingRef', 24: 'DestBearing', 25: 'DestDistanceRef', 26: 'DestDistance', 27: 'ProcessingMethod',
  28: 'AreaInformation', 29: 'DateStamp', 30: 'Differential', 31: 'HPositioningError',
};

/** DNG's, which are in IFD0 too. */
export const DNG_TAGS: Readonly<Record<number, string>> = {
  0xc612: 'DNGVersion', 0xc613: 'DNGBackwardVersion', 0xc614: 'UniqueCameraModel', 0xc615: 'LocalizedCameraModel',
  0xc616: 'CFAPlaneColor', 0xc617: 'CFALayout', 0xc618: 'LinearizationTable', 0xc619: 'BlackLevelRepeatDim', 0xc61a: 'BlackLevel',
  0xc61b: 'BlackLevelDeltaH', 0xc61c: 'BlackLevelDeltaV', 0xc61d: 'WhiteLevel', 0xc61e: 'DefaultScale', 0xc61f: 'DefaultCropOrigin',
  0xc620: 'DefaultCropSize', 0xc621: 'ColorMatrix1', 0xc622: 'ColorMatrix2', 0xc623: 'CameraCalibration1',
  0xc624: 'CameraCalibration2', 0xc625: 'ReductionMatrix1', 0xc626: 'ReductionMatrix2', 0xc627: 'AnalogBalance',
  0xc628: 'AsShotNeutral', 0xc629: 'AsShotWhiteXY', 0xc62a: 'BaselineExposure', 0xc62b: 'BaselineNoise',
  0xc62c: 'BaselineSharpness', 0xc62d: 'BayerGreenSplit', 0xc62e: 'LinearResponseLimit', 0xc62f: 'CameraSerialNumber',
  0xc630: 'LensInfo', 0xc631: 'ChromaBlurRadius', 0xc632: 'AntiAliasStrength', 0xc633: 'ShadowScale', 0xc634: 'DNGPrivateData',
  0xc635: 'MakerNoteSafety', 0xc65a: 'CalibrationIlluminant1', 0xc65b: 'CalibrationIlluminant2', 0xc65c: 'BestQualityScale',
  0xc65d: 'RawDataUniqueID', 0xc68b: 'OriginalRawFileName', 0xc68c: 'OriginalRawFileData', 0xc68d: 'ActiveArea',
  0xc68e: 'MaskedAreas', 0xc68f: 'AsShotICCProfile', 0xc690: 'AsShotPreProfileMatrix', 0xc691: 'CurrentICCProfile',
  0xc692: 'CurrentPreProfileMatrix', 0xc6bf: 'ColorimetricReference', 0xc6f3: 'CameraCalibrationSignature',
  0xc6f4: 'ProfileCalibrationSignature', 0xc6f5: 'ExtraCameraProfiles', 0xc6f6: 'AsShotProfileName',
  0xc6f7: 'NoiseReductionApplied', 0xc6f8: 'ProfileName', 0xc6f9: 'ProfileHueSatMapDims', 0xc6fa: 'ProfileHueSatMapData1',
  0xc6fb: 'ProfileHueSatMapData2', 0xc6fc: 'ProfileToneCurve', 0xc6fd: 'ProfileEmbedPolicy', 0xc6fe: 'ProfileCopyright',
  0xc714: 'ForwardMatrix1', 0xc715: 'ForwardMatrix2', 0xc716: 'PreviewApplicationName', 0xc717: 'PreviewApplicationVersion',
  0xc718: 'PreviewSettingsName', 0xc719: 'PreviewSettingsDigest', 0xc71a: 'PreviewColorSpace', 0xc71b: 'PreviewDateTime',
  0xc71c: 'RawImageDigest', 0xc71d: 'OriginalRawFileDigest', 0xc71e: 'SubTileBlockSize', 0xc71f: 'RowInterleaveFactor',
  0xc725: 'ProfileLookTableDims', 0xc726: 'ProfileLookTableData', 0xc740: 'OpcodeList1', 0xc741: 'OpcodeList2',
  0xc74e: 'OpcodeList3', 0xc761: 'NoiseProfile', 0xc763: 'TimeCodes', 0xc764: 'FrameRate', 0xc772: 'TStop', 0xc789: 'ReelName',
  0xc791: 'OriginalDefaultFinalSize', 0xc792: 'OriginalBestQualityFinalSize', 0xc793: 'OriginalDefaultCropSize',
  0xc7a1: 'CameraLabel', 0xc7a3: 'ProfileHueSatMapEncoding', 0xc7a4: 'ProfileLookTableEncoding', 0xc7a5: 'BaselineExposureOffset',
  0xc7a6: 'DefaultBlackRender', 0xc7a7: 'NewRawImageDigest', 0xc7a8: 'RawToPreviewGain', 0xc7b5: 'DefaultUserCrop',
  0xc7e9: 'DepthFormat', 0xc7ea: 'DepthNear', 0xc7eb: 'DepthFar', 0xc7ec: 'DepthUnits', 0xc7ed: 'DepthMeasureType',
  0xc7ee: 'EnhanceParams', 0xcd2d: 'ProfileGainTableMap', 0xcd2e: 'SemanticName', 0xcd30: 'SemanticInstanceID',
  0xcd31: 'CalibrationIlluminant3', 0xcd32: 'CameraCalibration3', 0xcd33: 'ColorMatrix3', 0xcd34: 'ForwardMatrix3',
  0xcd38: 'MaskSubArea', 0xcd40: 'ProfileGainTableMap2', 0xcd43: 'ColumnInterleaveFactor', 0xcd44: 'ImageSequenceInfo',
  0xcd46: 'ImageStats', 0xcd47: 'ProfileDynamicRange', 0xcd48: 'ProfileGroupName', 0xcd49: 'JXLDistance', 0xcd4a: 'JXLEffort',
  0xcd4b: 'JXLDecodeSpeed',
};

/** Tags that only say where in the file something is. */
export const PLACES: ReadonlySet<number> = new Set([
  0x002e, 0x0111, 0x0117, 0x0144, 0x0145, 0x014a, 0x0201, 0x0202, 0x02bc, 0x8769, 0x8825, 0xa005, 0xea1c,
]);
